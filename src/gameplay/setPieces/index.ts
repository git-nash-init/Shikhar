/** Runs the planned set pieces one after the other and announces them. */
import * as THREE from 'three';
import type { DamageSource } from '../../core/types';
import type { SetPieceKind } from '../../core/types';
import { AvalancheChase } from './avalancheChase';
import { BlizzardFront } from './blizzardFront';
import { BridgeCollapse } from './bridgeCollapse';
import { IceBreakup } from './iceBreakup';
import type { PieceWorld, SetPiece } from './piece';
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
    }
  }

  get danger(): number {
    return this.current?.danger ?? 0;
  }

  private onDamage(source: DamageSource): void {
    if (this.current?.sources.includes(source)) this.current.caught = true;
  }

  update(dt: number): void {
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
      const down = run?.down !== false || (state !== 'run' && state !== 'paused');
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
    if (hero.z < plan.z || !this.world.heroActive || dt <= 0) return;
    if (piece instanceof BridgeCollapse ? !piece.ready() : Math.abs(hero.x - this.world.ctx.world.pathCenterX(hero.z)) > LANE) return;
    this.ready = null;
    this.current = piece;
    piece.start();
    this.world.ctx.events.emit('setPiece:started', { kind: plan.kind, position: piece.focus(this.at).clone() });
    this.hooks.started(plan);
  }

  private finish(piece: SetPiece, survived: boolean): void {
    this.current = null;
    piece.stop();
    this.past.push(piece);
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
  }
}
