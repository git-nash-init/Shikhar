/** Thirty days of a player, with and without the meta layer's rewards. */
import { CHARACTERS, ROUTES } from '../../src/core/constants';
import { Rng, hash32 } from '../../src/core/rng';
import { SaveStore } from '../../src/core/save';
import type { RouteId } from '../../src/core/types';
import { COST_GROWTH, UPGRADES, upgradeCost, upgradeLevel } from '../../src/gameplay/upgrades';
import { createMeta } from '../../src/meta';
import { dayNumber, dayText } from '../../src/meta/day';
import { AVERAGE, EXPERT, NEW, blend, playRun, type Skill } from './simulate';

export interface DayRow {
  day: number;
  runs: number;
  /** Stones from the runs themselves, and from this layer. */
  trail: number;
  meta: number;
  rank: number;
  stars: number;
}

export interface Economy {
  rows: DayRow[];
  /** What was reached and on which day. */
  firsts: Record<string, number>;
  grades: Record<string, number>;
  sources: Record<string, number>;
  spent: number;
  /** Stones not spent at the end. */
  purse: number;
}

export interface Habit {
  runsPerDay: number;
  goal: Skill;
  /** Runs until the player has learned what they will. */
  learning: number;
}
export const CASUAL: Habit = { runsPerDay: 2, goal: blend(AVERAGE, EXPERT, 0.15), learning: 45 };
export const KEEN: Habit = { runsPerDay: 8, goal: blend(AVERAGE, EXPERT, 0.75), learning: 160 };

/** Prices to compare: the growth per level of gear, and a factor on the climbers. */
export interface Prices {
  growth: number;
  climbers: number;
}
export const TODAY: Prices = { growth: COST_GROWTH, climbers: 1 };
/** As they were before the meta layer: 400, 700 and 1,000 stones for the climbers. */
export const EARLIER: Prices = { growth: 1.6, climbers: 0.4 };

type Upgrade = (typeof UPGRADES)[number];
function price(def: Upgrade, level: number, prices: Prices): number | null {
  if (prices.growth === COST_GROWTH) return upgradeCost(def, level);
  return level >= def.maxLevel ? null : Math.round((def.baseCost * Math.pow(prices.growth, level)) / 5) * 5;
}

export function totalPrices(prices: Prices): { gear: number; climbers: number } {
  let gear = 0;
  for (const def of UPGRADES) for (let l = 0; l < def.maxLevel; l++) gear += price(def, l, prices)!;
  return { gear, climbers: CHARACTERS.reduce((sum, c) => sum + c.cost * prices.climbers, 0) };
}

export function simulate(habit: Habit, days: number, withMeta: boolean, prices: Prices = TODAY): Economy {
  const save = new SaveStore(null);
  const { data } = save;
  const first = dayNumber('2026-06-01')!;
  const meta = createMeta(save, dayText(first));
  const rng = new Rng(4242 + habit.runsPerDay);
  const out: Economy = { rows: [], firsts: {}, grades: { D: 0, C: 0, B: 0, A: 0, S: 0 }, sources: {}, spent: 0, purse: 0 };
  const note = (what: string, day: number) => (out.firsts[what] ??= day);
  const source = (what: string, stones: number) => (out.sources[what] = (out.sources[what] ?? 0) + stones);
  let runs = 0;

  const shop = (day: number) => {
    for (;;) {
      const discount = withMeta ? meta.perks().gearDiscount : 0;
      const options = UPGRADES.map((def) => ({ def, cost: price(def, upgradeLevel(data.upgrades, def), prices) }))
        .filter((o): o is { def: Upgrade; cost: number } => o.cost !== null)
        .map((o) => ({ ...o, cost: Math.round((o.cost * (1 - discount / 100)) / 5) * 5 }))
        .sort((a, b) => a.cost - b.cost);
      const climber = CHARACTERS.find((c) => !data.unlockedCharacters.includes(c.id));
      const gear = options[0];
      const fee = (climber?.cost ?? 0) * prices.climbers;
      if (climber && (!gear || fee <= gear.cost * 2)) {
        if (data.stones < fee) return;
        data.stones -= fee;
        out.spent += fee;
        data.unlockedCharacters.push(climber.id);
        note(`climber ${climber.id}`, day);
      } else if (gear) {
        if (data.stones < gear.cost) return;
        data.stones -= gear.cost;
        out.spent += gear.cost;
        data.upgrades[gear.def.id] = upgradeLevel(data.upgrades, gear.def) + 1;
      } else return void note('everything bought', day);
    }
  };

  for (let d = 1; d <= days; d++) {
    const today = dayText(first + d - 1);
    const row: DayRow = { day: d, runs: 0, trail: 0, meta: 0, rank: 1, stars: 0 };
    for (let r = 0; r < habit.runsPerDay; r++) {
      const open = ROUTES.filter((x) => x.requires === null || data.summitedRoutes.includes(x.requires)).map((x) => x.id);
      const routeId: RouteId = rng.chance(0.65) ? open[open.length - 1] : rng.pick(open);
      const skill = blend(NEW, habit.goal, runs / habit.learning);
      const before = data.stones;
      const result = playRun(meta, save, { routeId, seed: hash32(d, r, habit.runsPerDay), skill, daily: r === 0 && runs >= 3, bare: !withMeta });
      row.trail += data.stones - before;
      if (result.outcome === 'summit') note(`pass of ${routeId}`, d);
      const kept = data.stones;
      const report = meta.endRun(result, today);
      runs++;
      row.runs++;
      out.grades[report.grade!]++;
      note(`grade ${report.grade}`, d);
      for (const f of report.unlocks) note(`feature ${f}`, d);
      for (const c of report.collectionsDone) note(`set ${c.id}`, d);
      for (const id of report.cosmetics) note(id, d);
      for (const [k, v] of Object.entries(report.stones)) if (k !== 'total' && v) source(k, v);
      const camp = meta.camp(today);
      const daily = [...camp.missions, ...(camp.weekly?.missions ?? [])].filter((m) => m.done && !m.claimed);
      for (const m of daily) source(m.level === 'weekly' ? 'weekly' : 'missions', meta.claim(m.claimId)?.stones ?? 0);
      if (camp.weekly) source('weekly', meta.claim(camp.weekly.claimId)?.stones ?? 0);
      const rest = meta.claim('all');
      source('achievements', rest?.stones ?? 0);
      for (const id of rest?.cosmetics ?? []) note(id, d);
      if (withMeta) row.meta += data.stones - kept;
      else data.stones = kept;
      shop(d);
      if (camp.rank.rank >= 10) note('rank 10', d);
      if (camp.rank.rank >= 20) note('rank 20', d);
      if (camp.rank.rank >= 30) note('rank 30', d);
      row.rank = camp.rank.rank;
      row.stars = camp.rank.stars;
    }
    out.rows.push(row);
  }
  out.purse = data.stones;
  return out;
}

export function report(name: string, e: Economy): string {
  const runs = e.rows.reduce((s, r) => s + r.runs, 0);
  const trail = e.rows.reduce((s, r) => s + r.trail, 0);
  const extra = e.rows.reduce((s, r) => s + r.meta, 0);
  const lines = [`== ${name}: ${runs} runs, ${trail} stones from runs (${Math.round(trail / runs)} a run), ${extra} from meta (+${Math.round((100 * extra) / trail)}%), purse ${e.purse}`];
  lines.push(`day: trail+meta (rank)  ${e.rows.map((r) => `${r.day}: ${r.trail}+${r.meta} (${r.rank}${r.stars ? `*${r.stars}` : ''})`).join(' | ')}`);
  lines.push(`grades ${JSON.stringify(e.grades)}`, `sources ${JSON.stringify(e.sources)}`);
  lines.push(`first day of: ${Object.entries(e.firsts).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
  return lines.join('\n');
}
