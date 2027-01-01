/** Runs the planned set pieces one after the other and announces them. */
import * as THREE from 'three';
import type { DamageSource } from '../../core/types';
import type { SetPieceKind } from '../../core/types';
import { AvalancheChase } from './avalancheChase';
import { BlizzardFront } from './blizzardFront';
import { BridgeCollapse } from './bridgeCollapse';
import { IceBreakup } from './iceBreakup';
import type { PieceParty, PieceWorld, SetPiece } from './piece';
import type { SetPiecePlan } from './plan';
import { Rockslide } from './rockslide';
import { Stampede } from './stampede';

const MAKERS: Record<SetPieceKind, new (world: PieceWorld, plan: SetPiecePlan) => SetPiece> = {
  avalancheChase: AvalancheChase,
  stampede: Stampede,
  bridgeCollapse: BridgeCollapse,
  rockslide: Rockslide,
  iceBreakup: IceBreakup,
  blizzardFront: BlizzardFront,
};
/** Shown from this far ahead of the hero to this far behind, per tier. */
const SHOW_AHEAD = { low: 70, medium: 100, high: 130 } as const;
const DROP_BEHIND = 40;
/** Anyone further from the trail than this has walked round it. */
const LANE = 24;
/** Playing together: it begins from the last of those who are this close behind the first. */
const TOGETHER = 25;
/** Whoever is further behind that point than this could not get away, so it spares them. */
const TOO_FAR_BEHIND = 12;
/** A start that arrives late is made up in steps of this, up to so many seconds. */
const CATCH_UP = 0.05;
const MOST_LATE = 3;

export interface SetPieceHooks {
  started(plan: SetPiecePlan): void;
  ended(plan: SetPiecePlan, survived: boolean): void;
}

export class SetPieces {
  readonly root = new THREE.Group();
  /** The one that is running. */
  current: SetPiece | null = null;
  /** All of the run's pieces, built while loading, in the order in which the hero meets them. */
  private queue: SetPiece[] = [];
  /** The same ones by their number in the plan, and which of them have begun. Every machine counts alike. */
  private all: SetPiece[] = [];
  private readonly begun = new Set<SetPiece>();
  private ready: SetPiece | null = null;
  private readonly past: SetPiece[] = [];
  private readonly done: SetPiece[] = [];
  private readonly at = new THREE.Vector3();

  constructor(private readonly world: PieceWorld, private readonly hooks: SetPieceHooks) {
    this.root.name = 'setPieces';
    world.ctx.events.on('player:damaged', ({ source }) => this.onDamage(source));
  }

  begin(plans: readonly SetPiecePlan[]): void {
    for (const plan of plans) {
      const piece = new MAKERS[plan.kind](this.world, plan);
      this.root.add(piece.group);
      piece.build();
      this.queue.push(piece);
      this.all.push(piece);
    }
  }

  get danger(): number {
    return this.current?.danger ?? 0;
  }

  private onDamage(source: DamageSource): void {
    if (this.current?.sources.includes(source)) this.current.caught = true;
  }

  update(dt: number): void {
    const { party } = this.world;
    if (party?.host && this.world.ctx.coop?.live && dt > 0) this.watch(party);
    const hero = this.world.ctx.player.position;
    for (let i = this.past.length - 1; i >= 0; i--) {
      this.past[i].idle(dt);
      if (hero.z - this.past[i].plan.end < DROP_BEHIND) continue;
      // Hidden, not freed: freeing is work too, and the end of the run does it.
      this.past[i].group.visible = false;
      this.done.push(this.past[i]);
      this.past.splice(i, 1);
    }
    if (this.current) {
      const piece = this.current;
      piece.idle(dt);
      const { run } = this.world.ctx.gameplay;
      // A fall in health, the summit, or leaving for camp ends it: whoever was told it began hears that it is over.
      const { state } = this.world.ctx.flow;
      // Together it goes on for the others when one of them is down, and waits for nobody.
      const down = (party ? !run : run?.down !== false) || (state !== 'run' && state !== 'paused');
      if (party && run?.down) piece.caught = true;
      if (down || piece.step(dt)) this.finish(piece, !down && !piece.caught);
      return;
    }
    if (!this.ready) {
      const next = this.queue[0];
      if (!next || next.plan.z - hero.z > (SHOW_AHEAD[this.world.ctx.render.tier] ?? SHOW_AHEAD.medium)) return;
      this.queue.shift();
      // Already behind the hero (a debug jump): never spring it from there.
      if (hero.z > next.plan.end - 4) {
        this.done.push(next);
        return;
      }
      this.ready = next;
      next.group.visible = true;
      return;
    }
    const piece = this.ready;
    piece.idle(dt);
    const { plan } = piece;
    if (hero.z > plan.end - 4 && !(piece instanceof BridgeCollapse)) {
      this.ready = null;
      this.past.push(piece);
      return;
    }
    if (piece instanceof BridgeCollapse && hero.z > plan.end + 2) {
      this.ready = null;
      this.past.push(piece);
      return;
    }
    // What moves for everyone begins on the host's word. The bridge gives way under each in turn.
    if (party && !(piece instanceof BridgeCollapse)) return;
    if (hero.z < plan.z || !this.world.heroActive || dt <= 0) return;
    if (piece instanceof BridgeCollapse ? !piece.ready() : Math.abs(hero.x - this.world.ctx.world.pathCenterX(hero.z)) > LANE) return;
    this.ready = null;
    this.current = piece;
    this.begun.add(piece);
    piece.origin.copy(hero);
    piece.start();
    this.world.ctx.events.emit('setPiece:started', { kind: plan.kind, position: piece.focus(this.at).clone() });
    this.hooks.started(plan);
  }

  /** Host: the first standing hero who steps into one starts it for everyone. */
  private watch(party: PieceParty): void {
    const standing = party.standing();
    for (let i = 0; i < this.all.length; i++) {
      const piece = this.all[i];
      if (this.begun.has(piece) || piece instanceof BridgeCollapse) continue;
      const { plan } = piece;
      let lead = -Infinity;
      let leadX = 0;
      for (const h of standing) {
        if (h.z < plan.z || h.z > plan.end - 4 || h.z < lead) continue;
        if (Math.abs(h.x - this.world.ctx.world.pathCenterX(h.z)) > LANE) continue;
        lead = h.z;
        leadX = h.x;
      }
      if (lead === -Infinity) continue;
      let from = lead;
      for (const h of standing) if (h.z < from && h.z > lead - TOGETHER) from = h.z;
      this.spring(i, leadX, from, 0);
      party.started(i, plan.kind, leadX, from);
      return;
    }
  }

  /** Starts one from a given spot, `late` seconds after it really began. */
  spring(index: number, x: number, z: number, late: number): void {
    const piece = this.all[index];
    if (!piece || this.begun.has(piece)) return;
    if (this.current) this.finish(this.current, !this.current.caught);
    this.begun.add(piece);
    if (this.ready === piece) this.ready = null;
    for (const list of [this.queue, this.past, this.done]) {
      const at = list.indexOf(piece);
      if (at >= 0) list.splice(at, 1);
    }
    const { ctx } = this.world;
    const own = ctx.player.position.z;
    piece.watching = piece.plan.kind !== 'blizzardFront' && (own < z - TOO_FAR_BEHIND || own > piece.plan.end);
    piece.origin.set(x, ctx.world.heightAt(x, z), z);
    piece.group.visible = true;
    this.current = piece;
    piece.start();
    if (!piece.watching) {
      ctx.events.emit('setPiece:started', { kind: piece.plan.kind, position: piece.focus(this.at).clone() });
      this.hooks.started(piece.plan);
    }
    for (let left = Math.min(late, MOST_LATE); left > 1e-3; left -= CATCH_UP) piece.step(Math.min(left, CATCH_UP));
  }

  /** It was over before this player came back. */
  skip(index: number): void {
    const piece = this.all[index];
    if (piece) this.begun.add(piece);
  }

  private finish(piece: SetPiece, survived: boolean): void {
    this.current = null;
    piece.stop();
    if (this.world.party?.host && !(piece instanceof BridgeCollapse)) this.world.party.ended(this.all.indexOf(piece), survived);
    this.past.push(piece);
    if (piece.watching) return;
    this.world.ctx.events.emit('setPiece:ended', { kind: piece.plan.kind, survived });
    this.hooks.ended(piece.plan, survived);
  }

  clear(): void {
    if (this.current) this.finish(this.current, false);
    for (const piece of [this.ready, ...this.past, ...this.done, ...this.queue]) piece?.dispose();
    this.ready = null;
    this.past.length = 0;
    this.done.length = 0;
    this.queue = [];
    this.all = [];
    this.begun.clear();
  }
}
