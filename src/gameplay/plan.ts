/** Run plan: stages, weather and light, from a route and a seed. Pure. */
import { ROUTES, STAGE_LENGTH, getRouteDef } from '../core/constants';
import { Rng, hashString } from '../core/rng';
import type { BiomeId, RouteId, RunPlan, WeatherKind } from '../core/types';

export function dayKeyUtc(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function dailySeed(dayKey: string): number {
  return hashString(`daily:${dayKey}`);
}

/** Today's route: one of the routes this player has opened. */
export function dailyRoute(seed: number, unlocked: readonly RouteId[]): RouteId {
  return unlocked.length ? unlocked[seed % unlocked.length] : 'route1';
}

const WEATHERS: readonly WeatherKind[] = ['clear', 'mist', 'snow', 'blizzard'];

/** Relative chance of clear, mist, snow and blizzard. */
export function weatherWeights(biome: BiomeId, d: number, firstRoute: boolean): [number, number, number, number] {
  if (firstRoute) return biome === 'glacier' ? [6, 0, 4, 0] : biome === 'forest' ? [7, 3, 0, 0] : [9, 1, 0, 0];
  switch (biome) {
    case 'glacier':
      return [Math.max(0.3, 3 - 3 * d), 0.4, 4, 5 * d * d];
    case 'forest':
      return [4 - 2 * d, 4, 2.5 * d, 0];
    case 'ruins':
      return [4 - 2 * d, 3, 3 * d, 0.8 * d * d];
    default:
      return [5 - 2 * d, 2.5, 1.5 * d, 0];
  }
}

function pickWeighted<T>(items: readonly T[], weights: readonly number[], roll: number): T {
  let total = 0;
  for (const w of weights) total += w;
  let left = roll * total;
  for (let i = 0; i < items.length; i++) {
    left -= weights[i];
    if (left < 0) return items[i];
  }
  return items[0];
}

export function buildRunPlan(routeId: RouteId, seed: number, daily: boolean): RunPlan {
  const route = getRouteDef(routeId);
  const firstRoute = route.id === ROUTES[0].id;
  const rng = new Rng(seed).fork(`plan:${route.id}`);
  const count = route.biomes.length;
  const dawn = rng.range(7, 9);
  const dusk = rng.range(16.4, 18.2);
  const stages = route.biomes.map((biome, index) => {
    const t = count > 1 ? index / (count - 1) : 0;
    const difficulty = Math.min(1, route.difficulty + (1 - route.difficulty) * 0.2 * t);
    return {
      index,
      biome,
      zStart: index * STAGE_LENGTH,
      zEnd: (index + 1) * STAGE_LENGTH,
      difficulty,
      weather: pickWeighted(WEATHERS, weatherWeights(biome, difficulty, firstRoute), rng.next()),
      timeOfDay: dawn + (dusk - dawn) * t,
    };
  });
  return { seed, routeId: route.id, daily, difficulty: route.difficulty, stages, length: count * STAGE_LENGTH };
}
