/** Builds and shares geometry per kind, and hands out animated figures. */
import * as THREE from 'three';
import type { CreatureKind, QualityTier } from '../../core/types';
import type { Creature } from '../creature';
import { crawler, guardian, wraith, yeti } from './others';
import { animateBiped, animateCrawler, animateQuadruped, animateWraith, type Animator } from './poses';
import { bear, leopard, wolf, yak } from './quadrupeds';
import { Rig, createCoat, createGeometry } from './rig';
import { buildFigure, type FigureData, type FigureShape } from './sculpt';
import type { CreatureMaterials } from './surface';

export const SHAPES: Record<CreatureKind, FigureShape> = { yeti, guardian, wraith, crawler, wolf, leopard, bear, yak };

/** `near` bodies serve the one to three nearest creatures; `far` ones the rest, the fur layers and every shadow. */
export type Detail = 'near' | 'far';

/** Cell size of the sculpting grid (larger = fewer triangles) and share of the hair tufts. */
type Build = readonly [detail: number, hair: number];
const NEAR: Record<Exclude<QualityTier, 'low'>, Build> = { medium: [1.42, 0.75], high: [1.18, 1] };
const FAR: Record<Exclude<QualityTier, 'low'>, Build> = { medium: [2.6, 0.3], high: [2.25, 0.3] };
/**
 * On phones: about 4-5k triangles near (yeti 6k), about 2k beyond and for the shadows. Without fur
 * layers the body itself has to carry the look, and triangles are the cheap part of it there.
 */
const NEAR_LOW: Record<CreatureKind, Build> = {
  yeti: [1.8, 0.6], guardian: [1.65, 0], wraith: [1.45, 0], crawler: [1.45, 0], wolf: [1.7, 0.6], leopard: [1.6, 0.4], bear: [1.65, 0.5], yak: [1.7, 0.5],
};
const FAR_LOW: Record<CreatureKind, Build> = {
  yeti: [2.5, 0.2], guardian: [2.5, 0], wraith: [2.5, 0], crawler: [2.5, 0], wolf: [2.6, 0.2], leopard: [2.5, 0.2], bear: [2.6, 0.2], yak: [2.8, 0.2],
};

/** Mesh arrays are kept between runs so only the first run pays for sculpting. */
const cache = new Map<string, FigureData>();

export function figureData(kind: CreatureKind, tier: QualityTier, detail: Detail = 'near'): FigureData {
  const key = `${kind}:${tier}:${detail}`;
  let data = cache.get(key);
  if (!data) {
    const far = detail === 'far';
    const [cell, hair] = tier === 'low' ? (far ? FAR_LOW : NEAR_LOW)[kind] : (far ? FAR : NEAR)[tier];
    data = buildFigure(SHAPES[kind], cell, 7919 + kind.length * 31 + kind.charCodeAt(0), hair);
    cache.set(key, data);
  }
  return data;
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export class Figure {
  readonly rig: Rig;
  /** Seconds until the next breath shows. */
  breath = 0;
  private readonly animator: Animator;
  private glow = 0;
  private seam = 0;
  private tilt = 0;
  private fresh = true;
  /** Pitch of the ground, sampled now and then by the owner; the body eases into it. */
  slope = 0;
  /** Seconds until the slope is sampled again. */
  slopeIn = 0;
  /** Time that has passed since the last pose. */
  pending = 0;

  constructor(readonly kind: CreatureKind, data: FigureData, geometry: THREE.BufferGeometry, materials: CreatureMaterials) {
    this.rig = new Rig(data, geometry, kind === 'wraith' ? materials.mist : materials.solid);
    this.rig.mesh.name = `creature:${kind}`;
    this.rig.mesh.userData.rig = this.rig;
    this.rig.mesh.receiveShadow = kind !== 'wraith';
    this.animator =
      kind === 'yeti' || kind === 'guardian'
        ? animateBiped(this.rig, kind === 'guardian')
        : kind === 'wraith'
          ? animateWraith(this.rig)
          : kind === 'crawler'
            ? animateCrawler(this.rig)
            : animateQuadruped(this.rig, kind);
  }

  /** Shown again after a rest in the pool: nothing of the last creature it was may linger. */
  reset(c: Creature): void {
    this.fresh = true;
    this.breath = 0;
    this.glow = 0;
    this.seam = 0;
    this.tilt = 0;
    this.slope = 0;
    this.pending = 0;
    this.slopeIn = 0;
    this.rig.clear();
    this.rig.mesh.position.set(c.position.x, c.position.y + c.lift, c.position.z);
  }

  /** Limbs, eyes and seams; distant bodies may do this less often than `place`. */
  pose(c: Creature, dt: number): void {
    this.animator.update(c, dt);
    const k = Math.min(1, dt * 8);
    const eye = c.state === 'dead' || c.state === 'dormant' ? 0 : c.state === 'windup' ? 1.7 : c.alerted ? 1 : 0.35;
    this.glow += (eye - this.glow) * k;
    let seam = 0;
    if (this.kind === 'guardian') {
      if (c.state === 'waking') seam = smooth(c.stateTime / c.stateSpan) * (0.8 + 0.4 * Math.sin(c.stateTime * 23));
      else if (c.state !== 'dormant' && c.state !== 'dead') seam = (c.state === 'windup' ? 1.6 : 0.8) + 0.15 * Math.sin(c.age * 3);
    }
    this.seam += (seam - this.seam) * k;
  }

  /**
   * Puts the body where the creature is. `ease` below 1 glides there, for creatures that think ten
   * times a second. `snow` 0..1 lies on the coat; `shells` is the number of fur layers; `thin` 0..1
   * dissolves the body at the edge of sight.
   */
  place(c: Creature, dt: number, ease: number, scale: number, snow: number, shells: number, thin: number): void {
    const mesh = this.rig.mesh;
    const p = c.position;
    this.tilt += (this.slope - this.tilt) * Math.min(1, dt * 6);
    mesh.position.x += (p.x - mesh.position.x) * ease;
    mesh.position.y += (p.y + c.lift - mesh.position.y) * ease;
    mesh.position.z += (p.z - mesh.position.z) * ease;
    const from = this.fresh ? c.heading : mesh.rotation.y;
    let turn = c.heading - from;
    if (turn > Math.PI) turn -= Math.PI * 2;
    else if (turn < -Math.PI) turn += Math.PI * 2;
    this.fresh = false;
    mesh.rotation.set(-this.tilt, ease >= 1 ? c.heading : from + turn * ease, 0);
    mesh.scale.setScalar(scale);
    const fx = this.rig.fx;
    fx[0] = c.flash * 0.45;
    fx[1] = c.state === 'dead' ? smooth((c.stateTime / c.stateSpan - (c.def.deathTime > 1.05 ? 0.5 : 0.1)) / (c.def.deathTime > 1.05 ? 0.5 : 0.85)) : thin;
    fx[2] = this.glow;
    fx[3] = this.seam;
    this.rig.shells = shells;
    fx[4] = shells > 0 ? 1 : 0;
    fx[5] = snow;
  }

  dispose(): void {
    this.rig.dispose();
  }
}

export { createCoat, createGeometry };
