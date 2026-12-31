/** Climber rank: experience is the score of every run. Thirty ranks, then stars. */
import { COSMETICS } from './cosmetics';

export const MAX_RANK = 30;

export const RANK = {
  /** Score needed for rank 2, and how much more each later rank asks for. */
  first: 5000,
  growth: 4000,
  /** Score for each prestige star after rank 30. */
  star: 350_000,
  starStones: 60,
} as const;

export interface RankReward {
  rank: number;
  stones: number;
  /** Percent off camp gear, added to earlier ones. */
  discount: number;
  cosmetics: readonly string[];
}

const STONES: Partial<Record<number, number>> = { 12: 40, 18: 50, 21: 100, 27: 120, 29: 150, 30: 200 };
const DISCOUNT: Partial<Record<number, number>> = { 5: 2, 10: 2, 15: 2, 20: 2, 25: 2 };
const EVERY_RANK = 10;

export const RANK_REWARDS: readonly RankReward[] = Array.from({ length: MAX_RANK - 1 }, (_, i) => {
  const rank = i + 2;
  return {
    rank,
    stones: STONES[rank] ?? EVERY_RANK,
    discount: DISCOUNT[rank] ?? 0,
    cosmetics: COSMETICS.filter((c) => c.from.by === 'rank' && c.from.rank === rank).map((c) => c.id),
  };
});

/** Experience for going from `rank` to the next. */
export function rankCost(rank: number): number {
  return rank >= MAX_RANK ? RANK.star : RANK.first + RANK.growth * (rank - 1);
}

/** Experience needed in total to stand at `rank`. */
export function rankTotal(rank: number): number {
  const n = Math.min(MAX_RANK, Math.max(1, Math.floor(rank))) - 1;
  return RANK.first * n + (RANK.growth * n * (n - 1)) / 2;
}

export interface RankState {
  rank: number;
  stars: number;
  /** Experience inside the current rank or star, and what the next one takes. */
  into: number;
  need: number;
}

export function rankFor(xp: number): RankState {
  let rank = 1;
  while (rank < MAX_RANK && xp >= rankTotal(rank + 1)) rank++;
  const past = Math.max(0, xp - rankTotal(rank));
  const stars = rank === MAX_RANK ? Math.floor(past / RANK.star) : 0;
  return { rank, stars, into: Math.floor(past - stars * RANK.star), need: rankCost(rank) };
}

/** Percent off camp gear at this rank. */
export function gearDiscount(rank: number): number {
  let sum = 0;
  for (const r of RANK_REWARDS) if (r.rank <= rank) sum += r.discount;
  return sum;
}
