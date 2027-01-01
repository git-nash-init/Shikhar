/** Dangers the hero has met: they are marked from the moment the game announces them, never before. */
import type { HazardKind, SetPieceKind } from '../core/types';

export const MAX_DANGERS = 32;
/** The same thing going off again nearby is one mark. */
const SAME = 9;

export interface Danger {
  kind: HazardKind | SetPieceKind;
  setPiece: boolean;
  x: number;
  z: number;
}

export class DangerBook {
  readonly marks: Danger[] = [];

  add(kind: HazardKind | SetPieceKind, setPiece: boolean, x: number, z: number): void {
    // The river's pull is everywhere in the river: the water itself says so.
    if (kind === 'riverCurrent') return;
    for (const m of this.marks) if (Math.hypot(m.x - x, m.z - z) < SAME && m.setPiece === setPiece) return;
    if (this.marks.length >= MAX_DANGERS) {
      const loose = this.marks.findIndex((m) => !m.setPiece);
      this.marks.splice(Math.max(0, loose), 1);
    }
    this.marks.push({ kind, setPiece, x, z });
  }

  reset(): void {
    this.marks.length = 0;
  }
}
