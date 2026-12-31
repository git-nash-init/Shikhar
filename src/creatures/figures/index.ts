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

/** `near` bodies are sculpted per tier; `far` ones are shared and used beyond a few body lengths. */
export type Detail = 'near' | 'far';
const NEAR: Record<QualityTier, number> = { low: 1.95, medium: 1.45, high: 1.18 };
const NEAR_HAIR: Record<QualityTier, number> = { low: 0.5, medium: 0.75, high: 1 };
const FAR = 2.25;
const FAR_HAIR = 0.3;

/** Mesh arrays are kept between runs so only the first run pays for sculpting. */
const cache = new Map<string, FigureData>();

export function figureData(kind: CreatureKind, tier: QualityTier, detail: Detail = 'near'): FigureData {
  const far = detail === 'far';
  const key = far ? `${kind}:far` : `${kind}:${tier}`;
  let data = cache.get(key);
  if (!data) {
    data = buildFigure(SHAPES[kind], far ? FAR : NEAR[tier], 7919 + kind.length * 31 + kind.charCodeAt(0), far ? FAR_HAIR : NEAR_HAIR[tier]);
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

  constructor(readonly kind: CreatureKind, data: FigureData, geometry: THREE.BufferGeometry, materials: CreatureMaterials) {
    this.rig = new Rig(data, geometry, kind === 'wraith' ? materials.mist : materials.solid);
    this.rig.mesh.name = `creature:${kind}`;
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

  /** `snow` 0..1 lies on the coat; `shells` is the number of fur layers over the skin. */
  update(c: Creature, dt: number, slope: number, scale: number, snow: number, shells: number): void {
    const mesh = this.rig.mesh;
    this.animator.update(c, dt);
    this.tilt += (slope - this.tilt) * Math.min(1, dt * 6);
    mesh.position.set(c.position.x, c.position.y + c.lift, c.position.z);
    mesh.rotation.set(-this.tilt, c.heading, 0);
    mesh.scale.setScalar(scale);

    const k = Math.min(1, dt * 8);
    const eye = c.state === 'dead' || c.state === 'dormant' ? 0 : c.state === 'windup' ? 1.7 : c.alerted ? 1 : 0.35;
    this.glow += (eye - this.glow) * k;
    let seam = 0;
    if (this.kind === 'guardian') {
      if (c.state === 'waking') seam = smooth(c.stateTime / c.stateSpan) * (0.8 + 0.4 * Math.sin(c.stateTime * 23));
      else if (c.state !== 'dormant' && c.state !== 'dead') seam = (c.state === 'windup' ? 1.6 : 0.8) + 0.15 * Math.sin(c.age * 3);
    }
    this.seam += (seam - this.seam) * k;
    const fx = this.rig.fx;
    fx[0] = c.flash * 0.45;
    fx[1] = c.state === 'dead' ? smooth((c.stateTime / c.stateSpan - (c.def.deathTime > 1.05 ? 0.5 : 0.1)) / (c.def.deathTime > 1.05 ? 0.5 : 0.85)) : 0;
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
