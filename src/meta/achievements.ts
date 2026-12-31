/** Fourteen achievements of three tiers each: forty-two goals, every one a counter with a bar. */
import type { Fact } from './facts';

export const CATEGORIES = ['exploration', 'combat', 'survival', 'collection', 'coop', 'mastery'] as const;
export type AchievementCategory = (typeof CATEGORIES)[number];

export interface AchievementFamily {
  id: string;
  category: AchievementCategory;
  fact: Fact;
  tiers: readonly [number, number, number];
}

const family = (id: string, category: AchievementCategory, fact: Fact, ...tiers: [number, number, number]): AchievementFamily => ({
  id, category, fact, tiers,
});

export const ACHIEVEMENTS: readonly AchievementFamily[] = [
  family('distance', 'exploration', 'distance', 5000, 50_000, 200_000),
  family('routes', 'exploration', 'routesReached', 1, 3, 5),
  family('kills', 'combat', 'kills', 25, 250, 1000),
  family('bosses', 'combat', 'bosses', 1, 10, 50),
  family('dodges', 'combat', 'perfectDodges', 10, 100, 500),
  family('hazards', 'survival', 'hazardsCleared', 25, 250, 1000),
  family('clean', 'survival', 'cleanStages', 3, 30, 150),
  family('setPieces', 'survival', 'setPieces', 3, 25, 100),
  family('relics', 'collection', 'relicsFound', 3, 9, 18),
  family('pages', 'collection', 'pagesFound', 3, 9, 15),
  family('party', 'coop', 'coopRuns', 1, 10, 50),
  family('revives', 'coop', 'coopRevives', 1, 10, 50),
  family('grades', 'mastery', 'gradeA', 1, 15, 75),
  family('chain', 'mastery', 'bestChain', 15, 40, 80),
];

/** Stones for bronze, silver and gold. */
export const TIER_STONES = [15, 35, 80] as const;
export const TIER_NAMES = ['bronze', 'silver', 'gold'] as const;

export function achievementId(familyId: string, tier: number): string {
  return `${familyId}.${tier + 1}`;
}

export const ACHIEVEMENT_IDS: readonly string[] = ACHIEVEMENTS.flatMap((f) => f.tiers.map((_, i) => achievementId(f.id, i)));

export function findAchievement(id: string): { family: AchievementFamily; tier: number } | null {
  for (const f of ACHIEVEMENTS) for (let i = 0; i < 3; i++) if (achievementId(f.id, i) === id) return { family: f, tier: i };
  return null;
}
