/**
 * Keeps the frame inside its tier budget by spending less on the planar mirror,
 * the one pass that can shrink without being noticed. It first pulls the
 * mirror's far plane in; if that is not enough (scenery is culled by chunk, so
 * it often is not) the mirror rests and water falls back to the sky reflection
 * until there is clearly room for it again. Pure logic.
 */
export interface FrameCost {
  drawCalls: number;
  triangles: number;
}

const REST_SECONDS = 3;
const MIN_REACH = 0.2;

export class MirrorGovernor {
  /** Fraction of the tier's reflection distance. */
  reach = 1;
  /** True while the mirror must not be rendered. */
  resting = false;
  private rest = 0;
  private readonly cost: FrameCost = { drawCalls: 0, triangles: 0 };

  reset(): void {
    this.reach = 1;
    this.resting = false;
    this.rest = 0;
    this.cost.drawCalls = this.cost.triangles = 0;
  }

  /** Call after each frame with its totals and what the mirror pass of it cost (zeros when skipped). */
  update(dt: number, frame: FrameCost, mirrorCalls: number, mirrorTriangles: number, budget: FrameCost): void {
    const load = Math.max(frame.drawCalls / budget.drawCalls, frame.triangles / budget.triangles);
    if (mirrorCalls > 0) {
      this.cost.drawCalls = mirrorCalls;
      this.cost.triangles = mirrorTriangles;
      if (load > 0.95) this.reach = Math.max(MIN_REACH, this.reach * 0.85);
      else if (load < 0.8) this.reach = Math.min(1, this.reach * 1.02);
      if (load > 0.99 && this.reach < 0.5) {
        this.resting = true;
        this.rest = REST_SECONDS;
      }
    } else if (this.resting) {
      this.rest -= dt;
      const withMirror = Math.max(
        (frame.drawCalls + this.cost.drawCalls) / budget.drawCalls,
        (frame.triangles + this.cost.triangles) / budget.triangles,
      );
      if (this.rest <= 0 && withMirror < 0.93) this.resting = false;
    }
  }
}
