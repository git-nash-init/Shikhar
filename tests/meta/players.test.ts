import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/core/constants';
import { SaveStore } from '../../src/core/save';
import type { RouteId } from '../../src/core/types';
import { createMeta, type RunReport } from '../../src/meta';
import { GRADES, type Grade } from '../../src/meta/tables';
import { DAY } from './helpers';
import { AVERAGE, EXPERT, NEW, playRun, type Skill } from './simulate';

function play(routeId: RouteId, skill: Skill, gear: number, seed: number, players?: number): RunReport {
  const save = new SaveStore(null);
  for (const id of ['warmCoat', 'ironLungs', 'vitality', 'sharpAxe']) save.data.upgrades[id] = Math.min(5, gear);
  const meta = createMeta(save, DAY);
  return meta.endRun(playRun(meta, save, { routeId, seed, skill, players }), DAY);
}

const SEEDS = Array.from({ length: 60 }, (_, i) => (i + 1) * 7919);

describe('grades of scripted climbers on the real layouts', () => {
  const table: string[] = [];
  ROUTES.forEach((route, n) => {
    it(route.id, () => {
      const share = (skill: Skill, gear: number) => {
        const reports = SEEDS.map((seed) => play(route.id, skill, gear, seed));
        const scores = reports.map((r) => r.score).sort((a, b) => a - b);
        const at = (g: Grade) => reports.filter((r) => GRADES.indexOf(r.grade!) >= GRADES.indexOf(g)).length / reports.length;
        const spread = GRADES.map((g) => `${g} ${Math.round((100 * reports.filter((r) => r.grade === g).length) / reports.length)}%`).join(' ');
        return { at, text: `median ${scores[30]}, pass ${Math.round((100 * reports.filter((r) => r.summit).length) / 60)}%, ${spread}` };
      };
      const fresh = share(NEW, n);
      const average = share(AVERAGE, n);
      const expert = share(EXPERT, n + 1);
      table.push(`${route.id} new: ${fresh.text}`, `${route.id} average: ${average.text}`, `${route.id} expert: ${expert.text}`);
      if (n === ROUTES.length - 1) console.log(table.join('\n'));

      // A newcomer to the first route gets a C nearly always; later routes are hard for one.
      expect(fresh.at('C')).toBeGreaterThan(n === 0 ? 0.85 : 0.6);
      expect(fresh.at('A')).toBeLessThan(0.1);
      expect(average.at('B')).toBeGreaterThan(0.85);
      expect(average.at('A')).toBeLessThan(0.5);
      expect(average.at('S')).toBeLessThan(0.05);
      expect(expert.at('A')).toBeGreaterThan(0.95);
      expect(expert.at('S')).toBeGreaterThan(0.6);
      expect(expert.at('S')).toBeLessThan(0.97);
    });
  });

  it('is the same every time', () => {
    expect(play('route3', AVERAGE, 2, 99)).toEqual(play('route3', AVERAGE, 2, 99));
  });

  it('co-op never pays less than solo', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const solo = play('route2', AVERAGE, 1, seed);
      for (const players of [2, 4]) {
        const team = play('route2', AVERAGE, 1, seed, players);
        expect(team.score).toBeGreaterThan(solo.score);
        expect(team.stones.total).toBeGreaterThanOrEqual(solo.stones.total);
        expect(GRADES.indexOf(team.grade!)).toBeGreaterThanOrEqual(GRADES.indexOf(solo.grade!));
      }
    }
  });
});
