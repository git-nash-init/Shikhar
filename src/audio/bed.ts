/** Plays one set piece's bed: its two loops building up, and the scattered sounds. */
import type { SetPieceKind } from '../core/types';
import { bedPart, type BedPart } from './loopBake';
import { Loop } from './loops';
import type { Mixer } from './mixer';
import { buildUp, GrainClock, SET_PIECES, type SetPieceSpec } from './setpieces';
import type { AnySfxId } from './sfx';

const PARTS: readonly BedPart[] = ['low', 'high'];

export class SetPieceBed {
  private readonly loops: Loop[];
  /** Each loop's level at the start, as a share of its built-up level. */
  private readonly floor: number[];
  private readonly clock: GrainClock;
  readonly spec: SetPieceSpec;

  constructor(
    private mixer: Mixer,
    readonly kind: SetPieceKind,
    rand: () => number = Math.random,
  ) {
    this.spec = SET_PIECES[kind];
    const parts = PARTS.filter((part) => this.spec.layers.some((l) => bedPart(l) === part));
    this.floor = parts.map((part) => {
      let start = 0;
      let end = 0;
      for (const l of this.spec.layers) {
        if (bedPart(l) !== part) continue;
        start += l.level[0];
        end += l.level[1];
      }
      return end > 0 ? start / end : 0;
    });
    this.loops = parts.map((part) => new Loop(mixer.ac, mixer.world, () => mixer.store.loop(`${kind}:${part}`), rand));
    this.clock = new GrainClock(this.spec, rand);
  }

  /** The loops' levels; `age` in seconds since it began, `rate` below 1 in slow motion. */
  update(age: number, rate: number, when = this.mixer.ac.currentTime): void {
    const k = buildUp(this.spec, age);
    for (let i = 0; i < this.loops.length; i++) {
      this.loops[i].set(this.floor[i] + (1 - this.floor[i]) * k, rate * (0.8 + 0.2 * k), when, 0.12);
    }
  }

  /** The scattered sounds. */
  tick(age: number, emit: (id: AnySfxId, volume: number) => void): void {
    this.clock.tick(age, emit);
  }

  stop(fade: number): void {
    for (const loop of this.loops) loop.stop(fade);
  }
}
