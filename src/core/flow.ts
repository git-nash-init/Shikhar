import type { FlowApi, GameContext, GameState, RouteId, RunOutcome, RunResult } from './types';
import * as THREE from 'three';

const DEATH_DELAY_MS = 1700;
const SUMMIT_DELAY_MS = 1400;
/** A stuck ad call must never trap the player on a blank screen. */
const AD_TIMEOUT_MS = 45_000;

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

  private busy = false;
  private lastRun: { routeId: RouteId; daily: boolean } | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private ctx: GameContext) {
    ctx.events.on('player:died', () => this.schedule(() => this.onHeroDown(), DEATH_DELAY_MS));
    ctx.events.on('run:summit', () => this.schedule(() => this.onSummit(), SUMMIT_DELAY_MS));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'run') this.pause();
        ctx.save.flush();
      }
    });
  }

  /** Called every frame by the loop. */
  update(): void {
    if (this.ctx.input.consume('pause')) {
      if (this.state === 'run') this.pause();
      else if (this.state === 'paused') this.resume();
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
    this.runOverPhase = phase;
    if (phase !== 'none') {
      this.ctx.events.emit('runOver:phase', { phase, result: this.lastResult ?? undefined });
    }
  }

  private schedule(fn: () => void, ms: number): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      fn();
    }, ms);
  }

  private cancelScheduled(): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
  }

  private async showCamp(state: 'menu' | 'camp'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const { ctx } = this;
      this.cancelScheduled();
      this.setPhase('none');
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
    try {
      const { ctx } = this;
      this.cancelScheduled();
      this.setPhase('none');
      this.setState('boot');
      const plan = ctx.gameplay.createRunPlan(routeId, {
        daily: opts?.daily,
        seed: opts?.seed ?? ctx.debug.seed ?? undefined,
      });
      this.lastRun = { routeId, daily: plan.daily };
      ctx.gameplay.clearRun();
      ctx.creatures.clear();
      await ctx.world.buildRun(plan);
      const startZ = 6;
      const startX = ctx.world.pathCenterX(startZ);
      const characterId = ctx.save.data.selectedCharacter;
      ctx.player.spawn(characterId, new THREE.Vector3(startX, ctx.world.heightAt(startX, startZ), startZ));
      ctx.player.setCameraMode('follow');
      ctx.gameplay.startRun(plan, characterId);
      ctx.player.setControlEnabled(true);
      this.setState('run');
    } finally {
      this.busy = false;
    }
  }

  async retry(): Promise<void> {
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
    // Leaving by choice is not a natural break, so no ad is requested here.
    this.lastResult = this.ctx.gameplay.finalizeRun('abandoned');
    this.ctx.save.flush();
    await this.toCamp();
  }

  private onHeroDown(): void {
    if (this.state !== 'run' && this.state !== 'paused') return;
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
    if (this.state !== 'run' && this.state !== 'paused') return;
    this.ctx.player.setControlEnabled(false);
    this.setState('runOver');
    void this.finish('summit');
  }

  /** The run is finally over: bank the result, allow at most one ad, then show results. */
  private async finish(outcome: RunOutcome): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const { ctx } = this;
      this.lastResult = ctx.gameplay.finalizeRun(outcome);
      ctx.save.flush();
      await withTimeout(ctx.monetization.onRunEnded(this.lastResult), AD_TIMEOUT_MS, undefined);
      this.setPhase('results');
    } finally {
      this.busy = false;
    }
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

  async declineRevive(): Promise<void> {
    if (this.state !== 'runOver' || this.runOverPhase !== 'reviveOffer') return;
    await this.finish('died');
  }
}
