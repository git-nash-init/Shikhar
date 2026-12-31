/**
 * Brings a finished figure down to a triangle budget, and makes the few hundred
 * triangles its shadow needs. Points of one body part that fall in the same small
 * cell become one point; colours meet in crisp lines as before and nothing tears,
 * because points at the same place always move together. The face is left alone.
 */
export interface Figure {
  pos: number[];
  nor: number[];
  col: number[];
  uv: number[];
  si: number[];
  sw: number[];
  sf: number[];
  idx: number[];
  /** Body part each vertex belongs to; negative parts (fur, locks) are never merged. */
  part: number[];
  /** Colour before shading, so stripes and seams stay apart. */
  hex: number[];
  /** Vertices below this are the face and keep their numbers. */
  faceEnd: number;
}

const TURNS = 9;

/** Which way a normal mostly points, so the two sides of a thin sheet are not merged. */
function side(nor: readonly number[], o: number): number {
  const x = nor[o], y = nor[o + 1], z = nor[o + 2];
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  return ax >= ay && ax >= az ? (x > 0 ? 0 : 1) : ay >= az ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5;
}

/** Numbers the places vertices are merged into. */
function gather(f: Figure, cell: number, fine: (x: number, y: number, z: number) => number, out: Int32Array): number {
  const { pos, nor, part, faceEnd } = f;
  const known = new Map<number, number>();
  let count = 0;
  for (let i = 0; i < out.length; i++) {
    if (i < faceEnd || part[i] < 0) {
      out[i] = count++;
      continue;
    }
    const o = i * 3;
    const c = cell * fine(pos[o], pos[o + 1], pos[o + 2]);
    const gx = Math.floor((pos[o] + 1.02) / c), gy = Math.floor((pos[o + 1] + 0.2) / c), gz = Math.floor((pos[o + 2] + 1.02) / c);
    const key = (((part[i] * 6 + side(nor, o)) * 2048 + gx) * 2048 + gy) * 2048 + gz;
    let place = known.get(key);
    if (place === undefined) known.set(key, (place = count++));
    out[i] = place;
  }
  return count;
}

function survivors(idx: readonly number[], place: Int32Array): number {
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = place[idx[t]], b = place[idx[t + 1]], c = place[idx[t + 2]];
    if (a !== b && b !== c && a !== c) n++;
  }
  return n;
}

/** Merges until at most `budget` triangles are left. `fine` makes cells smaller where detail matters. */
export function* lighten(f: Figure, budget: number, fine: (x: number, y: number, z: number) => number = () => 1): Generator<void, void> {
  if (f.idx.length / 3 <= budget) return;
  const total = f.pos.length / 3;
  const place = new Int32Array(total);
  let low = 0.004, high = 0.2;
  for (let i = 0; i < TURNS; i++) {
    const mid = Math.sqrt(low * high);
    gather(f, mid, fine, place);
    if (survivors(f.idx, place) > budget) low = mid;
    else high = mid;
    yield;
  }
  const places = gather(f, high, fine, place);
  const at = new Float64Array(places * 6);
  const members = new Uint16Array(places);
  for (let i = 0; i < total; i++) {
    const p = place[i] * 6;
    for (let k = 0; k < 3; k++) {
      at[p + k] += f.pos[i * 3 + k];
      at[p + 3 + k] += f.nor[i * 3 + k];
    }
    members[place[i]]++;
  }
  // One vertex per place and colour (and per stretch of cloth pattern).
  const next: Omit<Figure, 'faceEnd'> = { pos: [], nor: [], col: [], uv: [], si: [], sw: [], sf: [], idx: [], part: [], hex: [] };
  const renamed = new Int32Array(total);
  const seen = new Map<string, number>();
  const shared: number[] = [];
  for (let i = 0; i < total; i++) {
    const own = i < f.faceEnd || f.part[i] < 0;
    const key = own ? '' : `${place[i]}|${f.hex[i]}|${Math.floor(f.uv[i * 2] * 2 + 0.01)}`;
    let n = own ? undefined : seen.get(key);
    if (n === undefined) {
      n = next.part.length;
      if (!own) seen.set(key, n);
      const p = place[i] * 6, m = members[place[i]];
      const l = Math.hypot(at[p + 3], at[p + 4], at[p + 5]) || 1;
      next.pos.push(at[p] / m, at[p + 1] / m, at[p + 2] / m);
      next.nor.push(at[p + 3] / l, at[p + 4] / l, at[p + 5] / l);
      next.col.push(0, 0, 0);
      next.uv.push(f.uv[i * 2], f.uv[i * 2 + 1]);
      for (let k = 0; k < 4; k++) {
        next.si.push(f.si[i * 4 + k]);
        next.sw.push(f.sw[i * 4 + k]);
      }
      next.sf.push(f.sf[i * 3], f.sf[i * 3 + 1], f.sf[i * 3 + 2]);
      next.part.push(f.part[i]);
      next.hex.push(f.hex[i]);
      shared.push(0);
    }
    for (let k = 0; k < 3; k++) next.col[n * 3 + k] += f.col[i * 3 + k];
    shared[n]++;
    renamed[i] = n;
  }
  for (let n = 0; n < shared.length; n++) for (let k = 0; k < 3; k++) next.col[n * 3 + k] /= shared[n];
  for (let t = 0; t < f.idx.length; t += 3) {
    const [a, b, c] = [f.idx[t], f.idx[t + 1], f.idx[t + 2]];
    if (place[a] !== place[b] && place[b] !== place[c] && place[a] !== place[c]) next.idx.push(renamed[a], renamed[b], renamed[c]);
  }
  Object.assign(f, next);
}

/** Triangles over the same vertices, few enough for a shadow: whatever lies in one cell counts as one point. */
export function shadowIndex(f: Pick<Figure, 'pos' | 'idx'>, budget: number): number[] {
  const { pos, idx } = f;
  const total = pos.length / 3;
  const rep = new Int32Array(total);
  const build = (cell: number): number[] => {
    const known = new Map<number, number>();
    for (let i = 0; i < total; i++) {
      const o = i * 3;
      const key = (Math.floor((pos[o] + 2) / cell) * 2048 + Math.floor((pos[o + 1] + 1) / cell)) * 2048 + Math.floor((pos[o + 2] + 2) / cell);
      const first = known.get(key);
      if (first === undefined) known.set(key, i);
      rep[i] = first ?? i;
    }
    const out: number[] = [];
    const used = new Set<number>();
    for (let t = 0; t < idx.length; t += 3) {
      const a = rep[idx[t]], b = rep[idx[t + 1]], c = rep[idx[t + 2]];
      if (a === b || b === c || a === c) continue;
      const lo = Math.min(a, b, c), hi = Math.max(a, b, c);
      const key = (lo * 32768 + (a + b + c - lo - hi)) * 32768 + hi;
      if (used.has(key)) continue;
      used.add(key);
      out.push(a, b, c);
    }
    return out;
  };
  let low = 0.02, high = 0.25;
  for (let i = 0; i < 6; i++) {
    const mid = Math.sqrt(low * high);
    if (build(mid).length / 3 > budget) low = mid;
    else high = mid;
  }
  return build(high);
}

/** Keeps the strongest `keep` bones of every vertex: each one is four texture reads on the graphics chip. */
export function limitInfluences(si: number[], sw: number[], keep: number): void {
  for (let o = 0; o < sw.length; o += 4) {
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) {
      if (sw[o + b] <= sw[o + a]) continue;
      [sw[o + a], sw[o + b]] = [sw[o + b], sw[o + a]];
      [si[o + a], si[o + b]] = [si[o + b], si[o + a]];
    }
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      if (k >= keep) sw[o + k] = 0;
      sum += sw[o + k];
    }
    for (let k = 0; k < 4; k++) sw[o + k] /= sum || 1;
  }
}
