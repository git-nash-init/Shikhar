/** What the climbers wear from the wardrobe: shown on all four, kept apart in the cache, within the budget. */
import { describe, expect, it } from 'vitest';
import { GRADES } from '../../src/player/figure';
import { buildHuman } from '../../src/player/humanModel';
import { sculptHuman } from '../../src/player/modelCache';
import { PLAIN, leaveTrail, outfitOf } from '../../src/player/outfit';
import { COSMETICS, type CosmeticSlot } from '../../src/meta/cosmetics';
import type { GameContext } from '../../src/core/types';

const wearing = (equipped: Partial<Record<CosmeticSlot, string>>) => outfitOf({ progress: { equipped } } as unknown as GameContext);

describe('the wardrobe on the climbers', () => {
  it('is plain without the layer or with nothing worn', () => {
    expect(outfitOf({} as GameContext)).toBe(PLAIN);
    expect(wearing({ trail: 'trail.petals', title: 'title.pathfinder' })).toBe(PLAIN);
  });

  it('has colours for every jacket, pack and hat there is', () => {
    for (const { id, slot } of COSMETICS) {
      if (slot === 'jacket') expect(wearing({ jacket: id }).jacket, id).not.toBeNull();
      if (slot === 'pack') expect(wearing({ pack: id }).pack, id).not.toBeNull();
      if (slot === 'hat') expect(wearing({ hat: id }).hat, id).not.toBeNull();
    }
  });

  it('stays inside the phone budget on every climber, with any hat', { timeout: 120000 }, () => {
    for (const { id: hat, slot } of COSMETICS) {
      if (slot !== 'hat') continue;
      for (const who of ['tara', 'dorje', 'kabir', 'meher'] as const) {
        const { geometry } = buildHuman(who, GRADES.low.hero.detail, GRADES.low.hero.fit, wearing({ hat, jacket: 'jacket.glacier', pack: 'pack.rust' }));
        expect(geometry.drawRange.count / 3, `${who} ${hat}`).toBeLessThan(10000);
      }
    }
  });

  it('does not hand out the plain figure for a dressed one', { timeout: 60000 }, () => {
    const colours = (wear: ReturnType<typeof wearing>) => Array.from(sculptHuman('tara', GRADES.low.company, wear).geometry.getAttribute('color').array as Float32Array).join();
    const plain = colours(PLAIN);
    expect(colours(wearing({ jacket: 'jacket.glacier' }))).not.toBe(plain);
    expect(colours(PLAIN)).toBe(plain);
  });

  it('leaves few sparks at a step, and none with Reduce motion', () => {
    const made: [string, number][] = [];
    const ctx = (reduceMotion: boolean, trail?: string) => ({
      progress: { equipped: { trail } }, save: { data: { settings: { reduceMotion } } },
      render: { tier: 'low', spawnParticles: (kind: string, _: unknown, o: { count: number }) => made.push([kind, o.count]) },
    }) as unknown as GameContext;
    const at = {} as never;
    leaveTrail(ctx(true, 'trail.embers'), at, true);
    leaveTrail(ctx(false), at, true);
    leaveTrail(ctx(false, 'trail.petals'), at, false);
    expect(made).toEqual([]);
    for (const { id, slot } of COSMETICS) if (slot === 'trail') leaveTrail(ctx(false, id), at, true);
    expect(made.length).toBe(COSMETICS.filter((c) => c.slot === 'trail').length);
    for (const [, count] of made) expect(count).toBeLessThanOrEqual(2);
  });
});
