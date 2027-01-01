/** Camp progression: upgrades, routes, climbers and the daily expedition. */
import { CHARACTERS, ROUTES, getCharacterDef, getRouteDef } from '../core/constants';
import type { GameContext, MetaApi, RouteId } from '../core/types';
import { dailyRoute, dailySeed, dayKeyUtc } from './plan';
import { UPGRADES, upgradeCost, upgradeLevel } from './upgrades';

type MetaContext = Pick<GameContext, 'save' | 'events' | 'progress'>;

export function createCampMeta(ctx: MetaContext): MetaApi {
  const isRouteUnlocked = (id: RouteId): boolean => {
    const { requires } = getRouteDef(id);
    return requires === null || ctx.save.data.summitedRoutes.includes(requires);
  };
  const changed = () => {
    ctx.save.commit();
    ctx.events.emit('meta:changed', {});
  };
  /** The rank's share off the gear, rounded to five stones like every price. */
  const priceOf = (full: number | null): number | null =>
    full === null ? null : Math.round((full * (1 - (ctx.progress?.perks().gearDiscount ?? 0) / 100)) / 5) * 5;
  return {
    listUpgrades: () =>
      UPGRADES.map((def) => {
        const level = upgradeLevel(ctx.save.data.upgrades, def);
        const full = upgradeCost(def, level);
        const cost = priceOf(full);
        return {
          id: def.id,
          nameKey: `upgrade.${def.id}.name`,
          descKey: `upgrade.${def.id}.desc`,
          level,
          maxLevel: def.maxLevel,
          cost,
          ...(full !== null && cost !== full ? { fullCost: full } : {}),
        };
      }),
    buyUpgrade(id) {
      const def = UPGRADES.find((u) => u.id === id);
      if (!def) return false;
      const { data } = ctx.save;
      const level = upgradeLevel(data.upgrades, def);
      const cost = priceOf(upgradeCost(def, level));
      if (cost === null || data.stones < cost) return false;
      data.stones -= cost;
      data.upgrades[id] = level + 1;
      changed();
      return true;
    },
    listRoutes: () =>
      ROUTES.map((route) => {
        const unlocked = isRouteUnlocked(route.id);
        return {
          id: route.id,
          unlocked,
          lockKey: unlocked ? undefined : 'route.locked',
          bestScore: ctx.save.data.stats.bestScore[route.id] ?? 0,
          summits: ctx.save.data.stats.summitsByRoute[route.id] ?? 0,
          difficulty: route.difficulty,
          biomes: [...route.biomes],
        };
      }),
    listCharacters: () =>
      CHARACTERS.map((character) => ({
        id: character.id,
        unlocked: ctx.save.data.unlockedCharacters.includes(character.id),
        cost: character.cost,
        selected: ctx.save.data.selectedCharacter === character.id,
      })),
    unlockCharacter(id) {
      const { data } = ctx.save;
      const { cost } = getCharacterDef(id);
      if (data.unlockedCharacters.includes(id) || data.stones < cost) return false;
      data.stones -= cost;
      data.unlockedCharacters.push(id);
      changed();
      return true;
    },
    selectCharacter(id) {
      const { data } = ctx.save;
      if (!data.unlockedCharacters.includes(id) || data.selectedCharacter === id) return;
      data.selectedCharacter = id;
      changed();
    },
    getDaily() {
      const dayKey = dayKeyUtc();
      const seed = dailySeed(dayKey);
      const routeId = dailyRoute(seed, ROUTES.filter((r) => isRouteUnlocked(r.id)).map((r) => r.id));
      const { daily } = ctx.save.data;
      return { dayKey, seed, routeId, bestScore: daily.dayKey === dayKey ? daily.bestScore : 0 };
    },
  };
}
