import { describe, expect, it } from 'vitest';
import type { CreatureKind } from '../../src/core/types';
import { SHAPES, figureData } from '../../src/creatures/figures';
import { buildFigure } from '../../src/creatures/figures/sculpt';

const KINDS = Object.keys(SHAPES) as CreatureKind[];
/**
 * Triangles allowed for one body. Only the nearest one to three creatures use the detailed build;
 * the simple one serves the rest, the fur layers and the shadows, so it has the tighter limit.
 */
const LIMIT = { low: 5000, medium: 9200, high: 12_500 };
const FAR_LIMIT = { low: 2300, medium: 3600, high: 4600 };
const YETI = { low: [6100, 3500] };

describe('sculpted figures', () => {
  it.each(KINDS)('%s has sound, outward-facing, normalised geometry', (kind) => {
    const data = figureData(kind, 'high');
    const vertices = data.position.length / 3;
    expect(data.position.every(Number.isFinite)).toBe(true);
    expect(data.normal.every(Number.isFinite)).toBe(true);
    expect(data.color.length).toBe(vertices * data.colorSize);
    let volume = 0;
    for (let i = 0; i < data.index.length; i += 3) {
      const [a, b, c] = [data.index[i] * 3, data.index[i + 1] * 3, data.index[i + 2] * 3];
      expect(Math.max(a, b, c)).toBeLessThan(vertices * 3);
      const p = data.position;
      volume +=
        (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
    }
    expect(volume).toBeGreaterThan(0);
    for (let v = 0; v < vertices; v++) {
      const sum = data.skinWeight[v * 4] + data.skinWeight[v * 4 + 1] + data.skinWeight[v * 4 + 2] + data.skinWeight[v * 4 + 3];
      expect(Math.abs(sum - 1)).toBeLessThan(1e-4);
    }
    // Slot 0 is reserved for effect values.
    for (let v = 0; v < vertices; v++) expect(data.skinIndex[v * 4]).toBeGreaterThan(0);
  });

  it('keeps every body inside its triangle limit on each tier', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      for (const kind of KINDS) {
        const large = kind === 'yeti' && tier === 'low';
        expect(figureData(kind, tier).index.length / 3, `${kind} on ${tier}`).toBeLessThanOrEqual(large ? YETI.low[0] : LIMIT[tier]);
        expect(figureData(kind, tier, 'far').index.length / 3, `distant ${kind} on ${tier}`).toBeLessThanOrEqual(large ? YETI.low[1] : FAR_LIMIT[tier]);
      }
    }
  });

  it('is identical every time it is built', () => {
    const a = buildFigure(SHAPES.wolf, 1.4, 5);
    const b = buildFigure(SHAPES.wolf, 1.4, 5);
    expect(a.position).toEqual(b.position);
    expect(a.index).toEqual(b.index);
  });
});
