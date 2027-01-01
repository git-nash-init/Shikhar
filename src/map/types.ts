/** What the rest of the game sees of the map. */
import type { RouteId, RunPlan } from '../core/types';

/** A friend on the mountain. The list and its objects may be reused by the caller: values are copied. */
export interface Teammate {
  id: string | number;
  name: string;
  /** CSS colour, or 0xrrggbb. */
  colour: string | number;
  x: number;
  z: number;
  /** Radians around Y, as in `PlayerApi.facing`. */
  facing: number;
  downed: boolean;
}

export interface MapPreview {
  /** Fills its parent; drag to pan, pinch or wheel to zoom. */
  readonly element: HTMLElement;
  /** Resolves once the picture is painted (work is spread over frames). */
  readonly ready: Promise<void>;
  dispose(): void;
}

export interface MapApi {
  /** Adds the small map and the (closed) large one. Call once, after the interface exists. */
  mount(parent: HTMLElement): void;
  /** Call every frame, in every state, with real time. Draws only 10 to 15 times a second. */
  update(dt: number): void;
  /**
   * Paints the picture of a run in small slices. Await it on the loading screen, after
   * `world.buildRun(plan)`. Without it the picture is painted in one go at 'run:started',
   * which is still behind the loading screen.
   */
  prepare(plan: RunPlan): Promise<void>;
  setTeammates(list: readonly Teammate[]): void;
  /** Where the hero last fell on this route, in metres; null when there is no cairn. Set it for every run. */
  setLastFall(z: number | null): void;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  /** The whole-route map of a run that has not started. Set out with the same seed to get the same mountain. */
  preview(routeId: RouteId, seed: number): MapPreview;
  dispose(): void;
}
