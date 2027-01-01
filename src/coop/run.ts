/** The run a party is on, as the rest of the game sees it. */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { COOP, layoutHash, packSize, partyScale, type EmoteKind, type HeroView, type PartyApi, type PingKind, type Slot } from '../net';
import { SLOT_COLOURS, type CoopHero, type CoopRun } from './types';

/** Metres between two climbers at the start. */
const SHOULDER = 1.2;
const START_Z = 6;

export class SharedRun implements CoopRun {
  readonly heroes: CoopHero[] = [];
  readonly size: number;
  readonly scale;
  readonly revived = { health: COOP.revivedHealth, warmth: COOP.revivedWarmth, shield: COOP.revivedShield };
  readonly id: number;
  /** Set by the session: builds what stands for the teammates. */
  onPrepare: () => void = () => undefined;
  onLoaded: () => void = () => undefined;
  onPing: CoopRun['ping'] = () => undefined;
  onEmote: CoopRun['emote'] = () => undefined;
  /** This player dropped out of the run and came back to it. */
  readonly late: boolean;
  private readonly known = new Map<Slot, CoopHero>();

  constructor(private readonly ctx: GameContext, readonly party: PartyApi) {
    const { state } = party;
    this.id = state.runId;
    this.size = state.partySize;
    this.scale = partyScale(this.size);
    this.late = state.phase === 'run';
  }

  get host(): boolean {
    return this.party.state.isHost;
  }
  get self(): Slot {
    return this.party.state.self;
  }
  get live(): boolean {
    const { state } = this.party;
    return !this.party.closed && state.phase === 'run' && state.runId === this.id && state.secondsLeft <= 0;
  }

  packSize(planned: number): number {
    return packSize(planned, this.size);
  }

  /** Side by side on the path, the host on the left. */
  seat(slot: Slot, out: THREE.Vector3): THREE.Vector3 {
    const { world } = this.ctx;
    const x = world.pathCenterX(START_Z) + (slot - (Math.max(2, this.size) - 1) / 2) * SHOULDER;
    return out.set(x, world.heightAt(x, START_Z), START_Z);
  }

  startAt(out: THREE.Vector3): THREE.Vector3 {
    this.seat(this.self, out);
    if (!this.late) return out;
    // Back from a lost connection: beside a teammate who stands, or at least beside one.
    const mate = this.party.heroes.find((h) => h.fresh && !h.down) ?? this.party.heroes.find((h) => h.fresh);
    if (!mate) return out;
    const { world } = this.ctx;
    out.set(mate.x + SHOULDER, 0, mate.z - 1);
    world.resolveCollision(out, 0.4);
    out.y = world.heightAt(out.x, out.z);
    return out;
  }

  prepare(): void {
    this.onPrepare();
  }

  ping(kind: PingKind, x: number, z: number): void {
    this.onPing(kind, x, z);
  }

  emote(kind: EmoteKind): void {
    this.onEmote(kind);
  }

  loaded(layout: readonly string[]): void {
    this.onLoaded();
    this.party.loaded(layoutHash(layout));
  }

  /** Once per frame, right after the network. */
  refresh(): void {
    const { party } = this;
    this.heroes.length = 0;
    for (const m of party.state.members) {
      if (m.slot === this.self || !m.connected) continue;
      // The host judges by the newest position, guests only ever draw.
      const v = this.host ? party.latestHero(m.slot) : party.heroes.find((h) => h.slot === m.slot);
      if (!v?.fresh) continue;
      let hero = this.known.get(m.slot);
      if (!hero) {
        hero = {
          slot: m.slot, name: m.name, climber: m.climber, colour: SLOT_COLOURS[m.slot % SLOT_COLOURS.length],
          position: new THREE.Vector3(), velocity: new THREE.Vector3(), facing: 0, state: 'idle', invulnerable: false, grounded: true, lantern: false, down: false,
        };
        this.known.set(m.slot, hero);
      }
      fill(hero, v);
      this.heroes.push(hero);
    }
  }
}

function fill(hero: CoopHero, v: HeroView): void {
  hero.position.set(v.x, v.y, v.z);
  hero.velocity.set(v.vx, v.vy, v.vz);
  hero.facing = v.facing;
  hero.state = v.state;
  hero.invulnerable = v.invulnerable;
  hero.grounded = v.grounded;
  hero.lantern = v.lantern;
  hero.down = v.down;
}
