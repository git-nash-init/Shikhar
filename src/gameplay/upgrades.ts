/** Camp upgrades: levels, costs and what they do. Pure. */
export interface UpgradeDef {
  id: UpgradeId;
  maxLevel: number;
  baseCost: number;
}

export type UpgradeId =
  | 'warmCoat' | 'ironLungs' | 'vitality' | 'sharpAxe' | 'flarePouch'
  | 'teaFlask' | 'lanternOil' | 'sheruTraining' | 'luckyCharm';

/** The first level stays cheap; the later ones are what a month of climbs is for (docs/RETENTION.md, section 2). */
export const COST_GROWTH = 2.1;

export const UPGRADES: readonly UpgradeDef[] = [
  { id: 'warmCoat', maxLevel: 5, baseCost: 100 },
  { id: 'ironLungs', maxLevel: 5, baseCost: 90 },
  { id: 'vitality', maxLevel: 5, baseCost: 110 },
  { id: 'sharpAxe', maxLevel: 5, baseCost: 100 },
  { id: 'flarePouch', maxLevel: 4, baseCost: 80 },
  { id: 'teaFlask', maxLevel: 4, baseCost: 80 },
  { id: 'lanternOil', maxLevel: 4, baseCost: 80 },
  { id: 'sheruTraining', maxLevel: 3, baseCost: 150 },
  { id: 'luckyCharm', maxLevel: 4, baseCost: 120 },
];

export function upgradeLevel(levels: Record<string, number>, def: UpgradeDef): number {
  const raw = levels[def.id];
  return typeof raw === 'number' && raw > 0 ? Math.min(def.maxLevel, Math.floor(raw)) : 0;
}

/** Cost of going from `level` to the next one, or null at the top. */
export function upgradeCost(def: UpgradeDef, level: number): number | null {
  if (level >= def.maxLevel) return null;
  return Math.round((def.baseCost * Math.pow(COST_GROWTH, level)) / 5) * 5;
}

export interface UpgradeEffects {
  coldLoss: number;
  armour: number;
  bonusStamina: number;
  bonusHealth: number;
  axeDamage: number;
  flares: number;
  flareCap: number;
  teas: number;
  teaCap: number;
  oil: number;
  oilCap: number;
  /** Metres within which items fly to the hero. */
  magnet: number;
  stoneBonus: number;
}

export function upgradeEffects(levels: Record<string, number>): UpgradeEffects {
  const l = {} as Record<UpgradeId, number>;
  for (const def of UPGRADES) l[def.id] = upgradeLevel(levels, def);
  return {
    coldLoss: 1 - 0.09 * l.warmCoat,
    armour: 0.03 * l.warmCoat,
    bonusStamina: 12 * l.ironLungs,
    bonusHealth: 10 * l.vitality,
    axeDamage: 1 + 0.15 * l.sharpAxe,
    flares: 2 + l.flarePouch,
    flareCap: 4 + l.flarePouch,
    teas: 1 + Math.ceil(l.teaFlask / 2),
    teaCap: 2 + l.teaFlask,
    oil: 1 + Math.ceil(l.lanternOil / 2),
    oilCap: 2 + l.lanternOil,
    magnet: 1.8 + 0.6 * l.sheruTraining + 0.4 * l.luckyCharm,
    stoneBonus: 1 + 0.1 * l.luckyCharm,
  };
}
