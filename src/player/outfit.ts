/**
 * What the climber wears from the wardrobe, as colours for the sculptor. All four climbers wear
 * a piece in their own cut. Looks only: nothing here is read by the rules of the game.
 */
import type * as THREE from 'three';
import type { GameContext, ParticleKind } from '../core/types';
import { cosmetic } from '../meta/cosmetics';
import { shadeHex } from './headModel';

type Pair = readonly [number, number];

export interface Outfit {
  /** Part of every cache key a figure or its picture is kept under. */
  key: string;
  /** Shell, then shoulders and cuffs. */
  jacket: Pair | null;
  /** Body, then lid. */
  pack: Pair | null;
  hat: { style: string; colors: Pair } | null;
}

export const PLAIN: Outfit = { key: '', jacket: null, pack: null, hat: null };
let last: Outfit = PLAIN;

const colours = (id: string | undefined): Pair | null => cosmetic(id)?.colors ?? null;

/** The same object for as long as the same pieces are worn. */
export function outfitOf(ctx: Pick<GameContext, 'progress'>): Outfit {
  const worn = ctx.progress?.equipped;
  if (!worn) return PLAIN;
  const { jacket, pack, hat } = worn;
  const key = jacket || pack || hat ? `${jacket ?? ''}/${pack ?? ''}/${hat ?? ''}` : '';
  if (key === '') return PLAIN;
  if (last.key === key) return last;
  const hatColours = colours(hat);
  last = { key, jacket: colours(jacket), pack: colours(pack), hat: hat && hatColours ? { style: hat, colors: hatColours } : null };
  return last;
}

/** A climber's own pack colours, or those of the piece worn over them. */
export function packColours<T extends { main: number; lid: number; strap: number }>(own: T, wear: Outfit): T {
  return wear.pack ? { ...own, main: wear.pack[0], lid: wear.pack[1], strap: shadeHex(wear.pack[1], 0.6) } : own;
}

const TRAILS: Record<string, ParticleKind> = {
  'trail.embers': 'trailEmbers', 'trail.petals': 'trailPetals', 'trail.snowglow': 'trailGlow', 'trail.stardust': 'trailStars', 'trail.fireflies': 'trailFireflies',
};
const burst = { count: 3 };

/** The trail of one footstep. Few and short-lived; none with "Reduce motion". */
export function leaveTrail(ctx: GameContext, at: THREE.Vector3, sprint: boolean): void {
  const id = ctx.progress?.equipped.trail;
  if (!id || ctx.save.data.settings.reduceMotion) return;
  const kind = TRAILS[id];
  // Petals only come loose at a run.
  if (!kind || (kind === 'trailPetals' && !sprint)) return;
  burst.count = ctx.render.tier === 'low' ? 2 : 4;
  ctx.render.spawnParticles(kind, at, burst);
}
