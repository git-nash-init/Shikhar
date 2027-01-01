/**
 * Figures are sculpted once per character and grade; rigs get their own copy of the
 * parts that move. Keeps a second visit to the camp or a revive from rebuilding
 * meshes. Sculpting takes many frames' worth of time on a phone, so it is written as
 * a row of short steps: loading runs them in one go, pictures at camp one per frame.
 */
import type * as THREE from 'three';
import { buildShapes, type Shape } from './faceRig';
import type { Grade } from './figure';
import { buildHumanSteps, getHumanSpec, type HumanId } from './humanModel';
import { finish, type FaceData } from './meshBuilder';
import { PLAIN, type Outfit } from './outfit';

interface Sculpt {
  geometry: THREE.BufferGeometry;
  face: FaceData;
  shapes: Shape[];
}

/** Four climbers close up, one on the trail, and company with their pictures. */
const LIMIT = 10;
const cache = new Map<string, Sculpt>();

const keyOf = (id: HumanId, grade: Grade, wear: Outfit): string => `${id}:${wear.key}:${grade.detail.toFixed(2)}:${grade.fit.triangles}:${grade.fit.influences}`;

/** Makes sure a figure is in the cache, a piece at a time. */
export function* sculptSteps(id: HumanId, grade: Grade, wear: Outfit = PLAIN): Generator<void, Sculpt> {
  const key = keyOf(id, grade, wear);
  let made = cache.get(key);
  if (made) cache.delete(key);
  else {
    const { geometry, face } = yield* buildHumanSteps(id, grade.detail, grade.fit, wear);
    yield;
    made = { geometry, face, shapes: yield* buildShapes(getHumanSpec(id).face, face) };
    if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, made);
  return made;
}

/** The geometry returned is the caller's to dispose. */
export function sculptHuman(id: HumanId, grade: Grade, wear: Outfit = PLAIN): Sculpt {
  const made = finish(sculptSteps(id, grade, wear));
  // Only the skin moves; every other buffer could be shared, but three frees GPU
  // buffers per geometry, so a plain clone is the safe choice.
  return { ...made, geometry: made.geometry.clone() };
}
