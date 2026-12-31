/**
 * Figures are sculpted once per character and detail level; rigs get their own copy
 * of the parts that move. Keeps a second visit to the camp or a revive from
 * rebuilding meshes, and is small: at most eight entries.
 */
import type * as THREE from 'three';
import { buildShapes } from './faceRig';
import { buildHuman, getHumanSpec, type HumanId } from './humanModel';
import type { FaceData } from './meshBuilder';

interface Sculpt {
  geometry: THREE.BufferGeometry;
  face: FaceData;
  shapes: ReturnType<typeof buildShapes>;
}

const LIMIT = 8;
const cache = new Map<string, Sculpt>();

/** The geometry returned is the caller's to dispose. */
export function sculptHuman(id: HumanId, detail: number): Sculpt {
  const key = `${id}:${detail.toFixed(2)}`;
  let made = cache.get(key);
  if (made) cache.delete(key);
  else {
    const { geometry, face } = buildHuman(id, detail);
    made = { geometry, face, shapes: buildShapes(getHumanSpec(id).face, face) };
    if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, made);
  // Only the skin moves; every other buffer could be shared, but three frees GPU
  // buffers per geometry, so a plain clone is the safe choice.
  return { ...made, geometry: made.geometry.clone() };
}
