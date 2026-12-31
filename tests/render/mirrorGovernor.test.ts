import { describe, expect, it } from 'vitest';
import { MirrorGovernor } from '../../src/render/mirrorGovernor';

const budget = { drawCalls: 300, triangles: 550_000 };

describe('mirror governor', () => {
  it('shortens the reflection, then rests it when that does not help', () => {
    const g = new MirrorGovernor();
    for (let i = 0; i < 10; i++) g.update(1 / 30, { drawCalls: 217, triangles: 578_000 }, 60, 139_000, budget);
    expect(g.reach).toBeLessThan(0.5);
    expect(g.resting).toBe(true);
  });

  it('stays at rest while the mirror would not fit, and returns when it does', () => {
    const g = new MirrorGovernor();
    for (let i = 0; i < 10; i++) g.update(1 / 30, { drawCalls: 217, triangles: 578_000 }, 60, 139_000, budget);
    for (let i = 0; i < 200; i++) g.update(1 / 30, { drawCalls: 157, triangles: 439_000 }, 0, 0, budget);
    expect(g.resting).toBe(true);
    for (let i = 0; i < 200; i++) g.update(1 / 30, { drawCalls: 115, triangles: 300_000 }, 0, 0, budget);
    expect(g.resting).toBe(false);
  });

  it('leaves a frame inside the budget alone', () => {
    const g = new MirrorGovernor();
    for (let i = 0; i < 100; i++) g.update(1 / 30, { drawCalls: 154, triangles: 340_000 }, 50, 100_000, budget);
    expect(g.reach).toBe(1);
    expect(g.resting).toBe(false);
  });
});
