import type { FlowApi, GameContext, GameState, RouteId, RunOutcome, RunResult } from './types';
import * as THREE from 'three';
import type { CoopResult } from '../net';
import type { CoopRun } from '../coop/types';

/** Seconds of play between the hero falling (or reaching the shrine) and the run-over screens. */
const DEATH_DELAY_S = 1.7;
const SUMMIT_DELAY_S = 1.4;
/** A quiet beat after the revive offer closes, so an ad never lands under a finger. */
const DECLINE_SETTLE_MS = 800;
/** A stuck ad call must never trap the player on a blank screen. */
const AD_TIMEOUT_MS = 45_000;
/** Playing together: this many frames are shown before "ready" is sent, so that the slow first ones are over. */
const COOP_WARM_FRAMES = 4;
/** The party's fall has been seen already; this is only a breath before the results. */
const COOP_END_S = 0.4;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        console.warn('[flow] call failed', error);
        resolve(fallback);
      },
    );
  });
}

/**
 * The game's state machine: menu, camp, run, pause and the run-over sequence
 * (revive offer -> optional full-screen ad -> results). It is the only place
 * that decides when an ad may appear, and it only ever asks for one after a
 * run has finally ended.
 */
export class Flow implements FlowApi {
  state: GameState = 'boot';
  lastResult: RunResult | null = null;
  runOverPhase: 'none' | 'reviveOffer' | 'results' = 'none';

  lastCoop: CoopResult | null = null;

  private busy = false;
  /** Playing together: frames since the mountain was built, or -1 once the host has been told. */
  private warming = -1;
  private waitingForGo = false;
  private lastRun: { routeId: RouteId; daily: boolean } | null = null;
  /**
   * The end of the run that is on its way. It counts down in play time only, so
   * it waits while the game is paused or the app is in the background, and the
   * run-over screens (and any ad) can only ever open over a game in front.
   */
  private pendingEnd: { outcome: 'died' | 'summit'; remaining: number } | null = null;

  constructor(private ctx: GameContext) {
    ctx.i18n.register('en', { 'core.runFailed': 'The trail could not be prepared. Back at camp.' });
    ctx.i18n.register('hi', { 'core.runFailed': 'रास्ता तैयार नहीं हो सका। शिविर में वापसी।' });
    ctx.events.on('player:died', () => this.scheduleEnd('died', DEATH_DELAY_S));
    ctx.events.on('run:summit', () => this.scheduleEnd('summit', SUMMIT_DELAY_S));
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          // A shared run goes on without this player; it cannot wait for them.
          if (this.state === 'run' && !ctx.coop) this.pause();
          ctx.save.flush();
        }
      });
    }
  }

  /** Called every frame by the loop, with the frame's play time in seconds. */
  update(dt = 0): void {
    if (this.ctx.input.consume('pause')) {
      if (this.state === 'run') this.pause();
      else if (this.state === 'paused') this.resume();
    }
    if (this.ctx.coop) this.settleIn(this.ctx.coop);
    const pending = this.pendingEnd;
    // In a shared run the pause screen lies over a game that goes on.
    const running = this.state === 'run' || (this.state === 'paused' && !!this.ctx.coop);
    if (pending && running && !isHidden()) {
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        this.pendingEnd = null;
        if (this.state === 'paused') this.setState('run');
        if (this.ctx.coop) this.onPartyEnd(pending.outcome);
        else if (pending.outcome === 'summit') this.onSummit();
        else this.onHeroDown();
      }
    }
  }

  private setState(to: GameState): void {
    const from = this.state;
    if (from === to) return;
    this.state = to;
    this.ctx.input.reset();
    this.ctx.input.enabled = to === 'run';
    this.ctx.events.emit('state:changed', { from, to });
  }

  private setPhase(phase: 'none' | 'reviveOffer' | 'results'): void {
    const changed = this.runOverPhase !== phase;
    this.runOverPhase = phase;
    // 'none' is only news while the run-over screens are up (the quiet hold).
    if (phase !== 'none' || (changed && this.state === 'runOver')) {
      this.ctx.events.emit('runOver:phase', { phase, result: this.lastResult ?? undefined });
    }
  }

  private scheduleEnd(outcome: 'died' | 'summit', seconds: number): void {
    // A summit already on its way is never turned into a death.
    if (this.pendingEnd?.outcome === 'summit') return;
    this.pendingEnd = { outcome, remaining: seconds };
  }

  private async showCamp(state: 'menu' | 'camp'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const { ctx } = this;
      this.pendingEnd = null;
      this.runOverPhase = 'none';
      ctx.coop = null;
      const needsBuild = this.state !== 'menu' && this.state !== 'camp';
      if (needsBuild) {
        this.setState('boot');
        ctx.gameplay.clearRun();
        ctx.creatures.clear();
        ctx.player.despawn();
        await ctx.world.buildCamp();
      }
      ctx.player.setCameraMode('orbit', new THREE.Vector3(0, ctx.world.heightAt(0, 0) + 1.2, 0));
      this.setState(state);
    } catch (error) {
      // Nothing sensible is on screen: offer the one thing that always works.
      console.error('[flow] could not show the camp', error);
      showRestartScreen(this.ctx.i18n.language);
    } finally {
      this.busy = false;
    }
  }

  toMenu(): Promise<void> {
    return this.showCamp('menu');
  }

  toCamp(): Promise<void> {
    return this.showCamp('camp');
  }

  async startRun(routeId: RouteId, opts?: { daily?: boolean; seed?: number }): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    let failed = false;
    try {
      const { ctx } = this;
      ctx.coop = null;
      this.lastCoop = null;
      this.pendingEnd = null;
      this.runOverPhase = 'none';
      this.setState('boot');
      const plan = ctx.gameplay.createRunPlan(routeId, {
        daily: opts?.daily,
        seed: opts?.seed ?? ctx.debug.seed ?? undefined,
      });
      this.lastRun = { routeId, daily: plan.daily };
      ctx.gameplay.clearRun();
      ctx.creatures.clear();
      await ctx.world.buildRun(plan);
      if (ctx.map) {
        await ctx.map.prepare(plan);
        ctx.map.setLastFall(ctx.progress?.lastFall(routeId)?.z ?? null);
      }
      const startZ = 6;
      const startX = ctx.world.pathCenterX(startZ);
      const characterId = ctx.save.data.selectedCharacter;
      ctx.player.spawn(characterId, new THREE.Vector3(startX, ctx.world.heightAt(startX, startZ), startZ));
      ctx.player.setCameraMode('follow');
      ctx.gameplay.startRun(plan, characterId);
      ctx.player.setControlEnabled(true);
      this.setState('run');
    } catch (error) {
      console.error('[flow] could not start the run', error);
      failed = true;
    } finally {
      this.busy = false;
    }
    if (failed) {
      // Never leave the player on the loading screen: go back to camp and say so.
      await this.showCamp('camp');
      this.ctx.events.emit('ui:toast', { key: 'core.runFailed' });
    }
  }

  // ------------------------------------------------------------ playing together

  /**
   * The same as `startRun`, from the party's shared plan. The run is on show as soon as it is
   * built, but nobody can move before the host gives the go to everyone at once.
   */
  async startCoopRun(run: CoopRun): Promise<void> {
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 50));
    if (run.party.closed) return;
    this.busy = true;
    let failed = false;
    try {
      const { ctx } = this;
      const { setup, members } = run.party.state;
      this.lastCoop = null;
      this.pendingEnd = null;
      this.runOverPhase = 'none';
      this.lastRun = null;
      this.setState('boot');
      const plan = ctx.gameplay.createRunPlan(setup.routeId, { daily: setup.daily, seed: setup.seed });
      ctx.gameplay.clearRun();
      ctx.creatures.clear();
      ctx.coop = run;
      await ctx.world.buildRun(plan);
      if (ctx.map) {
        await ctx.map.prepare(plan);
        ctx.map.setLastFall(ctx.progress?.lastFall(plan.routeId)?.z ?? null);
      }
      const characterId = members.find((m) => m.slot === run.self)?.climber ?? ctx.save.data.selectedCharacter;
      ctx.player.spawn(characterId, run.startAt(new THREE.Vector3()));
      ctx.player.setCameraMode('follow');
      run.prepare();
      ctx.gameplay.startRun(plan, characterId);
      ctx.player.setControlEnabled(false);
      this.warming = 0;
      this.waitingForGo = true;
      this.setState('run');
    } catch (error) {
      console.error('[flow] could not start the shared run', error);
      failed = true;
    } finally {
      this.busy = false;
    }
    // The party may have broken up while the mountain was being built.
    if (!failed && !this.lastCoop) return;
    if (failed) run.party.leave();
    await this.showCamp('camp');
    this.ctx.events.emit('ui:toast', { key: 'core.runFailed' });
  }

  private settleIn(run: CoopRun): void {
    if (this.state !== 'run' && this.state !== 'paused') return;
    if (this.warming >= 0 && ++this.warming > COOP_WARM_FRAMES) {
      this.warming = -1;
      run.loaded(this.ctx.gameplay.layoutParts?.() ?? []);
    }
    if (this.waitingForGo && run.live) {
      this.waitingForGo = false;
      this.ctx.player.setControlEnabled(true);
    }
  }

  endCoopRun(result: CoopResult): void {
    const { ctx } = this;
    if (!ctx.coop || this.lastCoop) return;
    this.lastCoop = result;
    this.waitingForGo = false;
    this.warming = -1;
    if (this.state !== 'run' && this.state !== 'paused') return;
    if (result.end === 'summit') ctx.gameplay.partySummit?.();
    this.scheduleEnd(result.end === 'summit' ? 'summit' : 'died', result.end === 'summit' ? SUMMIT_DELAY_S : COOP_END_S);
  }

  /** No revive offer: the party was the second chance. */
  private onPartyEnd(pending: 'died' | 'summit'): void {
    if (this.state !== 'run') return;
    const end = this.lastCoop?.end;
    this.ctx.player.setControlEnabled(false);
    this.setState('runOver');
    // Cut short by the host or the connection: what was found is kept, and it is no death and no moment for an ad.
    const fell = end === 'allDown';
    void this.finish(pending === 'summit' ? 'summit' : fell ? 'died' : 'abandoned', { allowAd: pending === 'summit' || fell });
  }

  async retry(): Promise<void> {
    const { coop } = this.ctx;
    if (coop) {
      // The party meets in its lobby again; the host opens it.
      if (coop.host) coop.party.backToLobby();
      return this.toCamp();
    }
    const last = this.lastRun;
    if (!last) return this.toCamp();
    return this.startRun(last.routeId, { daily: last.daily });
  }

  pause(): void {
    if (this.state === 'run') this.setState('paused');
  }

  resume(): void {
    if (this.state === 'paused') this.setState('run');
  }

  async abandonRun(): Promise<void> {
    if (this.state !== 'paused' && this.state !== 'run') return;
    const { coop } = this.ctx;
    if (coop?.host && !this.lastCoop) {
      // Nobody can go on without the host's mountain: everyone gets their results.
      const run = this.ctx.gameplay.run;
      this.resume();
      coop.party.endRun('hostEnded', { elapsed: run?.elapsed ?? 0, distance: run?.distance ?? 0, stageReached: run?.stageIndex ?? 0 });
      return;
    }
    // Leaving by choice is not a natural break, so no ad is requested here. A
    // summit reached a moment before leaving still counts as a summit.
    const outcome: RunOutcome = this.pendingEnd?.outcome === 'summit' ? 'summit' : 'abandoned';
    this.pendingEnd = null;
    try {
      this.lastResult = this.ctx.gameplay.finalizeRun(outcome);
      this.ctx.save.flush();
    } catch (error) {
      console.error('[flow] could not bank the run', error);
    }
    if (coop && !coop.host) coop.party.leave();
    await this.toCamp();
  }

  private onHeroDown(): void {
    if (this.state !== 'run') return;
    const { ctx } = this;
    ctx.player.setControlEnabled(false);
    this.setState('runOver');
    if (ctx.gameplay.canRevive() && ctx.monetization.canOfferRevive) {
      this.setPhase('reviveOffer');
    } else {
      void this.finish('died');
    }
  }

  private onSummit(): void {
    if (this.state !== 'run') return;
    this.ctx.player.setControlEnabled(false);
    this.setState('runOver');
    void this.finish('summit');
  }

  /**
   * The run is finally over: bank the result, allow at most one ad, then show
   * results. No ad is allowed when the app is not in front or `allowAd` is false.
   */
  private async finish(outcome: RunOutcome, opts: { allowAd?: boolean; settleMs?: number } = {}): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    let banked = false;
    try {
      const { ctx } = this;
      this.lastResult = ctx.gameplay.finalizeRun(outcome);
      ctx.save.flush();
      banked = true;
      if (opts.settleMs) await new Promise((resolve) => setTimeout(resolve, opts.settleMs));
      const allowAd = opts.allowAd !== false && !isHidden();
      await withTimeout(ctx.monetization.onRunEnded(this.lastResult, { allowAd }), AD_TIMEOUT_MS, undefined);
    } catch (error) {
      console.error('[flow] could not finish the run', error);
    } finally {
      this.busy = false;
    }
    // Whatever happened above, the player always gets a way forward.
    if (banked) this.setPhase('results');
    else await this.showCamp('camp');
  }

  async acceptRevive(): Promise<boolean> {
    if (this.state !== 'runOver' || this.runOverPhase !== 'reviveOffer' || this.busy) return false;
    this.busy = true;
    try {
      const { ctx } = this;
      const earned = await withTimeout(ctx.monetization.showRewardedRevive(), AD_TIMEOUT_MS, false);
      if (!earned) return false;
      ctx.gameplay.revive();
      ctx.player.revive();
      ctx.player.setControlEnabled(true);
      this.runOverPhase = 'none';
      this.setState('run');
      return true;
    } finally {
      this.busy = false;
    }
  }

  async declineRevive(reason: 'button' | 'timeout' | 'back' = 'button'): Promise<void> {
    if (this.state !== 'runOver' || this.runOverPhase !== 'reviveOffer' || this.busy) return;
    // Close the offer first and hold for a beat: the ad, if any, must never open
    // straight from a tap, and never from the back button at all.
    this.setPhase('none');
    await this.finish('died', { allowAd: reason !== 'back', settleMs: DECLINE_SETTLE_MS });
  }
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

/** Last resort when no screen could be built: a plain message that restarts the game on tap. */
function showRestartScreen(language: string): void {
  if (typeof document === 'undefined' || document.getElementById('restart-screen')) return;
  const el = document.createElement('button');
  el.id = 'restart-screen';
  el.textContent =
    language === 'hi' ? 'कुछ गड़बड़ हो गई। दोबारा शुरू करने के लिए टैप करें।' : 'Something went wrong. Tap to restart.';
  el.style.cssText =
    'position:fixed;inset:0;z-index:9999;border:0;background:#0b1016;color:#e8e2d0;font:600 18px system-ui,sans-serif;padding:24px';
  el.addEventListener('click', () => location.reload());
  document.body.append(el);
}
