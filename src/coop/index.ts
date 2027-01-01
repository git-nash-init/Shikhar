/**
 * Playing together: joins the network layer and the game. This file is only ever reached through
 * `import()`, from `ctx.openNet()` or from the two-window test address, and brings all of `src/net`
 * with it. Alone, none of it is loaded.
 *
 * Every frame: news and positions come in (`net.update`), go to the modules, and what this game has
 * to say goes out. The rules themselves live in `gameplay` and `creatures`.
 */
import * as THREE from 'three';
import type { CharacterId, GameContext, RemoteHero, RouteId } from '../core/types';
import type { Teammate } from '../map/types';
import { createNet, type CoopResult, type HeroSample, type IncomingEvent, type NetApi, type PartyApi, type PartyState, type Slot } from '../net';
import { SharedRun } from './run';
import { Signs } from './signs';
import { SLOT_COLOURS } from './types';

export { SLOT_COLOURS } from './types';

export interface CoopOptions {
  storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } | null;
  /** Two windows of one browser. Nothing leaves the machine. */
  dev?: boolean;
  /** The other fresh heroes, every frame of a shared run, and [] when it ends. */
  teammates?: (list: readonly Teammate[]) => void;
  /** Tests bring their own. */
  net?: NetApi;
}

interface Figure {
  slot: Slot;
  rig: RemoteHero;
  seen: boolean;
}

const emptySample = (): HeroSample => ({
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0, state: 'idle', stateSeq: 0, health: 1, warmth: 1, stamina: 1,
  down: false, invulnerable: false, lantern: false, grounded: true, carrying: false, busy: false,
});

const at = new THREE.Vector3();

export class CoopSession {
  readonly net: NetApi;
  /** The run being built, played or looked back on. */
  run: SharedRun | null = null;
  signs: Signs | null = null;
  private readonly figures: Figure[] = [];
  private readonly sample = emptySample();
  private readonly mates: Teammate[] = [];
  private readonly queue: IncomingEvent[] = [];
  private readonly notes: (() => void)[] = [];
  private startedRun = -1;
  /** The mountain of this run stands: events can be handed on. */
  private built = false;
  private mapped = false;
  private warm = false;

  constructor(private readonly ctx: GameContext, private readonly o: CoopOptions) {
    // For two windows on one desk no address on the internet is needed, so none is given.
    const offline = o.dev ? { supabaseUrl: '', supabaseKey: '', iceServers: [] } : undefined;
    this.net = o.net ?? createNet({ storage: o.dev ? null : o.storage, dev: o.dev, config: offline });
    ctx.net = this.net;
    this.net.onParty((party) => this.watch(party));
  }

  private watch(party: PartyApi | null): void {
    for (const stop of this.notes.splice(0)) stop();
    this.queue.length = 0;
    this.startedRun = -1;
    if (!party) return;
    this.notes.push(
      party.onEvent((event) => {
        // What was said while this mountain was still being built is applied once it stands.
        if (this.built) this.receive(event);
        else this.queue.push(event);
      }),
      party.onChange((state) => this.changed(party, state)),
      party.onResult((result) => this.finish(result)),
      party.onClosed((why) => {
        // The connection is gone for good, or this player left: the run ends with what was found.
        const run = this.run;
        if (!run || run.party !== party || this.ctx.coop !== run) return;
        this.finish({ end: why === 'left' ? 'left' : 'hostLost', elapsed: 0, distance: 0, stageReached: 0, members: [] });
      }),
    );
    this.changed(party, party.state);
  }

  private changed(party: PartyApi, state: PartyState): void {
    if ((state.phase !== 'loading' && state.phase !== 'run') || state.runId === this.startedRun) return;
    this.startedRun = state.runId;
    this.built = false;
    this.queue.length = 0;
    this.clearFigures();
    const run = (this.run = new SharedRun(this.ctx, party));
    run.onPrepare = () => this.prepare(run);
    run.onLoaded = () => this.signs?.reveal(false);
    run.onPing = (kind, x, z) => this.ping(kind, x, z);
    run.onEmote = (kind) => this.emote(kind);
    void this.ctx.flow.startCoopRun?.(run).then(() => {
      if (this.run !== run || this.ctx.coop !== run) return;
      this.built = true;
      for (const event of this.queue.splice(0)) this.receive(event);
    });
  }

  private finish(result: CoopResult): void {
    this.ctx.flow.endCoopRun?.(result);
  }

  // ------------------------------------------------------------ figures

  private prepare(run: SharedRun): void {
    const { ctx } = this;
    this.signs = new Signs();
    ctx.render.scene.add(this.signs.root);
    for (const m of run.party.state.members) {
      this.signs.add(m.slot, m.name, SLOT_COLOURS[m.slot % SLOT_COLOURS.length]);
      if (m.slot === run.self || !ctx.player.createRemoteHero) continue;
      const rig = ctx.player.createRemoteHero(m.climber);
      run.seat(m.slot, at);
      rig.place(at.x, at.y, at.z, Math.atan2(ctx.world.pathCenterX(at.z + 16) - at.x, 16));
      ctx.render.scene.add(rig.group);
      this.figures.push({ slot: m.slot, rig, seen: false });
    }
    this.signs.reveal(true);
    this.warm = true;
  }

  private clearFigures(): void {
    for (const f of this.figures) f.rig.dispose();
    this.figures.length = 0;
    this.signs?.dispose();
    this.signs = null;
    this.warm = false;
  }

  // ------------------------------------------------------------ news

  private receive(event: IncomingEvent): void {
    const { ctx } = this;
    ctx.creatures.receive?.(event);
    ctx.gameplay.receive?.(event);
    if (event.type === 'ping') this.showPing(event.from, event.data);
    else if (event.type === 'emote') this.showEmote(event.from, event.data.kind);
  }

  private showPing(from: Slot, p: { kind: Parameters<Signs['ping']>[0]; x: number; z: number }): void {
    this.signs?.ping(p.kind, p.x, this.ctx.world.heightAt(p.x, p.z), p.z, SLOT_COLOURS[from % SLOT_COLOURS.length]);
  }

  private showEmote(from: Slot, kind: Parameters<Signs['emote']>[1]): void {
    this.signs?.emote(from, kind);
    const figure = this.figures.find((f) => f.slot === from);
    if (kind === 'dance' || kind === 'snowball') figure?.rig.gesture(kind);
    else if (kind === 'wave' || kind === 'cheer' || kind === 'thanks') figure?.rig.gesture(kind === 'cheer' ? 'cheer' : 'wave');
  }

  /** For the wheel of pings: marks the place for everyone, this player included. */
  ping(kind: Parameters<Signs['ping']>[0], x: number, z: number): void {
    if (!this.run?.live) return;
    this.run.party.send('ping', { kind, x, z });
    this.showPing(this.run.self, { kind, x, z });
  }

  emote(kind: Parameters<Signs['emote']>[1]): void {
    if (!this.run?.live) return;
    this.run.party.send('emote', { kind });
    // The sender's own climber does it too: teammates see the same on their screens.
    if (kind === 'dance' || kind === 'snowball') this.ctx.player.gesture?.(kind);
  }

  // ------------------------------------------------------------ per frame

  update(dt: number): void {
    const { ctx } = this;
    // What this game's hero and creatures did in the last frame goes out with this one.
    if (this.run && ctx.coop === this.run && this.built) this.tell(this.run);
    this.net.update(dt);
    const run = this.run;
    if (!run) return;
    if (ctx.coop !== run) {
      // Back at camp, or on a run of one's own.
      if (this.built || this.mapped) {
        this.built = false;
        this.clearFigures();
        if (this.mapped) this.o.teammates?.([]);
        this.mapped = false;
      }
      return;
    }
    run.refresh();
    if (!this.warm) return;
    this.draw(run, dt);
  }

  private tell(run: SharedRun): void {
    const { ctx, sample } = this;
    const { vitals } = ctx;
    ctx.player.sample?.(sample);
    sample.health = vitals.health / Math.max(1, vitals.maxHealth);
    sample.warmth = vitals.warmth / Math.max(1, vitals.maxWarmth);
    sample.stamina = vitals.stamina / Math.max(1, vitals.maxStamina);
    sample.down = ctx.gameplay.run?.down === true;
    sample.lantern = ctx.gameplay.run?.lanternOn === true;
    sample.busy = ctx.flow.state !== 'run';
    run.party.sendHero(sample);
  }

  private draw(run: SharedRun, dt: number): void {
    const { ctx, signs, mates } = this;
    const { party } = run;
    const { camera } = ctx.render;
    // Before the go the signs are all on show, to warm up; after it they follow the heroes.
    const settled = party.state.phase !== 'loading';
    mates.length = 0;
    signs?.update(settled ? dt : 0);
    for (const f of this.figures) {
      const view = party.heroes.find((h) => h.slot === f.slot);
      if (!view) {
        const gone = !party.state.members.some((m) => m.slot === f.slot);
        f.rig.group.visible = !gone;
        if (settled) signs?.hide(f.slot);
        continue;
      }
      f.seen = true;
      f.rig.group.visible = true;
      f.rig.update(dt, view, view.fresh);
      if (signs && !signs.gesturing(f.slot)) f.rig.endGesture();
      if (settled) signs?.show(f.slot, f.rig.group.position, view.down, view.reviveProgress, view.fresh, false, camera);
      if (!view.fresh) continue;
      const member = party.state.members.find((m) => m.slot === f.slot);
      mates.push({ id: f.slot, name: member?.name ?? '', colour: SLOT_COLOURS[f.slot % SLOT_COLOURS.length], x: view.x, z: view.z, facing: view.facing, downed: view.down });
    }
    if (settled) signs?.show(run.self, ctx.player.position, ctx.gameplay.run?.down === true, party.ownRevive, true, true, camera);
    this.o.teammates?.(mates);
    this.mapped = true;
  }

  // ------------------------------------------------------------ two windows, no menus

  /**
   * `?coop=host&room=TEST01` and `?coop=join&room=TEST01`: meets in the room and sets off as soon as
   * everyone is there. Only for development and tests.
   */
  async meet(how: { role: 'host' | 'join'; room: string; players: number }, routeId: RouteId, seed: number): Promise<void> {
    (window as unknown as Record<string, unknown>).__shikharCoop = this;
    // Both windows share one save, so the one who joins takes the next climber in the row.
    const mine = this.ctx.save.data.selectedCharacter;
    const row: readonly CharacterId[] = ['tara', 'dorje', 'kabir', 'meher'];
    const climber = how.role === 'host' ? mine : row[(row.indexOf(mine) + 1) % row.length];
    if (how.role === 'host') {
      const party = await this.net.host({ mode: 'dev', name: 'Asha', climber, routeId, code: how.room });
      party.setRoute(routeId, { seed });
      party.onChange((s) => {
        if (s.phase === 'lobby' && s.runId === 0 && s.members.length >= how.players && s.members.every((m) => m.ready && m.connected)) queueMicrotask(() => party.start());
      });
      return;
    }
    for (let tries = 0; ; tries++) {
      try {
        const party = await this.net.join(how.room, { mode: 'dev', name: 'Binod', climber });
        party.setReady(true);
        party.onChange((s) => {
          const me = s.members.find((m) => m.slot === s.self);
          if (s.phase === 'lobby' && me && !me.ready) party.setReady(true);
        });
        return;
      } catch (error) {
        // The other window may not be open yet.
        if (tries >= 40) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
    }
  }

  dispose(): void {
    for (const stop of this.notes.splice(0)) stop();
    this.clearFigures();
    this.net.dispose();
  }
}

export function createCoopSession(ctx: GameContext, options: CoopOptions): CoopSession {
  return new CoopSession(ctx, options);
}
