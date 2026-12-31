/**
 * Index lists for the terrain chunks. Every chunk stores one set of vertices;
 * a level of detail is only a list of triangles over them, shared by all
 * chunks. Levels are fine where people walk and coarse up the walls. Between
 * two neighbours the shared edge always has the columns of the coarser one, so
 * they meet without a crack at any pair of levels. No WebGL here.
 */
import { COLS, HALF_COLS, ROWS_PER_CHUNK } from './terrain';

/** What a chunk can meet at its front or back edge instead of another level. */
export const OPEN = 15;

interface LevelShape {
  /** Offsets from the centre column that are kept, on both sides. */
  columns: readonly number[];
  /** Up to this offset rows are `rows` apart; beyond it `wallRows`. */
  band: number;
  rows: number;
  wallRows: number;
}

/** Offsets from 0 to `to`, `step` apart, one [step, to] pair after another. */
function offsets(...spans: readonly (readonly [number, number])[]): number[] {
  const out = [0];
  for (const [step, to] of spans) while (out[out.length - 1] < to) out.push(out[out.length - 1] + step);
  return out;
}

/** Beyond this the walls fall away behind their own crest: nobody in the valley ever sees them. */
const RIM = 60;

/**
 * 0 is the whole table. 1 and 2 are exact where the hero can stand (2 while they
 * keep near the trail) and light on the walls. Each level's columns contain the next one's.
 */
export const SHAPES: readonly LevelShape[] = [
  { columns: offsets([1, HALF_COLS]), band: HALF_COLS, rows: 1, wallRows: 1 },
  { columns: offsets([1, 44], [2, RIM]), band: 44, rows: 1, wallRows: 2 },
  { columns: offsets([1, 24], [2, RIM]), band: 24, rows: 1, wallRows: 2 },
  { columns: offsets([2, 24], [4, 48], [2, RIM]), band: 24, rows: 2, wallRows: 4 },
  { columns: offsets([4, 48], [2, RIM]), band: 24, rows: 4, wallRows: 8 },
  { columns: offsets([8, 48], [4, RIM]), band: 24, rows: 8, wallRows: 8 },
];
export const COARSEST = SHAPES.length - 1;

/** Grid columns of a level, left to right. */
export function columnsOf(level: number): number[] {
  const { columns } = SHAPES[level];
  return [...columns.slice(1).reverse().map((k) => HALF_COLS - k), ...columns.map((k) => HALF_COLS + k)];
}

/** Rows of the walls: the first and last follow the finer band so the edge strips stay simple. */
function wallRowsOf({ rows, wallRows }: LevelShape): number[] {
  const out = [rows];
  for (let r = wallRows; r < ROWS_PER_CHUNK; r += wallRows) if (r > rows && r < ROWS_PER_CHUNK - rows) out.push(r);
  if (ROWS_PER_CHUNK - rows > rows) out.push(ROWS_PER_CHUNK - rows);
  return out;
}

/**
 * Which grid vertices a chunk stores. `slot[r * COLS + c]` is the vertex number
 * or -1; the skirt vertices of the two edges follow behind.
 */
export interface VertexSet { slot: Int16Array; count: number; finest: number; skirts: [Int16Array, Int16Array] }

export function vertexSet(finest: number): VertexSet {
  const slot = new Int16Array((ROWS_PER_CHUNK + 1) * COLS).fill(-1);
  const { band, rows } = SHAPES[finest];
  const edge = new Set(columnsOf(finest));
  for (let level = finest; level <= COARSEST; level++) {
    const shape = SHAPES[level];
    const walls = [0, ...wallRowsOf(shape), ROWS_PER_CHUNK];
    for (const c of columnsOf(level)) {
      if (Math.abs(c - HALF_COLS) <= Math.min(band, shape.band)) for (let r = 0; r <= ROWS_PER_CHUNK; r += level === finest ? rows : shape.rows) slot[r * COLS + c] = 0;
      for (const r of walls) slot[r * COLS + c] = 0;
    }
  }
  let count = 0;
  for (let i = 0; i < slot.length; i++) if (slot[i] === 0) slot[i] = count++;
  const skirts: [Int16Array, Int16Array] = [new Int16Array(COLS).fill(-1), new Int16Array(COLS).fill(-1)];
  for (const skirt of skirts) for (const c of edge) skirt[c] = count++;
  return { slot, count, finest, skirts };
}

/** Joins two rows of vertices (`a` before `b` along Z) whose columns need not match. */
function zipRows(out: number[], a: readonly number[], b: readonly number[], va: (c: number) => number, vb: (c: number) => number): void {
  let i = 0;
  let j = 0;
  while (i < a.length - 1 || j < b.length - 1) {
    const na = i < a.length - 1 ? a[i + 1] : Infinity;
    const nb = j < b.length - 1 ? b[j + 1] : Infinity;
    if (na <= nb) out.push(va(a[i]), vb(b[j]), va(a[++i]));
    else out.push(va(a[i]), vb(b[j]), vb(b[++j]));
  }
}

/** Joins two columns (`a` left of `b`) whose rows need not match. */
function zipColumns(out: number[], a: readonly number[], b: readonly number[], va: (r: number) => number, vb: (r: number) => number): void {
  let i = 0;
  let j = 0;
  while (i < a.length - 1 || j < b.length - 1) {
    const na = i < a.length - 1 ? a[i + 1] : Infinity;
    const nb = j < b.length - 1 ? b[j + 1] : Infinity;
    if (na <= nb) out.push(va(a[i]), va(a[++i]), vb(b[j]));
    else out.push(va(a[i]), vb(b[j + 1]), vb(b[j++]));
  }
}

/** Triangles of one level between neighbours of level `front` (smaller z) and `back`, either of which may be OPEN. */
export function buildLevel(set: VertexSet, level: number, front: number, back: number): Uint16Array {
  const shape = SHAPES[level];
  const { slot, skirts } = set;
  const at = (r: number, c: number) => slot[r * COLS + c];
  const columns = columnsOf(level);
  const out: number[] = [];
  const first = shape.rows;
  const last = ROWS_PER_CHUNK - shape.rows;

  // The two edges.
  const edgeOf = (other: number) => (other === OPEN ? columns : columnsOf(Math.max(level, other)));
  const low = edgeOf(front);
  const high = edgeOf(back);
  zipRows(out, low, columns, (c) => at(0, c), (c) => at(first, c));
  zipRows(out, columns, high, (c) => at(last, c), (c) => at(ROWS_PER_CHUNK, c));
  if (front === OPEN) zipRows(out, columns, columns, (c) => skirts[0][c], (c) => at(0, c));
  if (back === OPEN) zipRows(out, columns, columns, (c) => at(ROWS_PER_CHUNK, c), (c) => skirts[1][c]);

  // The inside, one column strip after another.
  const fine: number[] = [];
  for (let r = first; r <= last; r += shape.rows) fine.push(r);
  const coarse = wallRowsOf(shape);
  const rowsAt = (c: number) => (Math.abs(c - HALF_COLS) <= shape.band ? fine : coarse);
  for (let k = 0; k + 1 < columns.length; k++) {
    const l = columns[k];
    const r = columns[k + 1];
    zipColumns(out, rowsAt(l), rowsAt(r), (row) => at(row, l), (row) => at(row, r));
  }
  return Uint16Array.from(out);
}
