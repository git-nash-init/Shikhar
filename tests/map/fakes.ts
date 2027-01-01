/** Just enough of a browser for the drawing code to run in Node. */
import type { CreatureInfo, CreatureKind, RunPlan } from '../../src/core/types';
import { buildRunPlan } from '../../src/gameplay/plan';

export interface FakeCanvas {
  width: number;
  height: number;
  calls: { name: string; args: unknown[] }[];
  record: boolean;
  getContext(): unknown;
}

const METHODS = [
  'setTransform', 'scale', 'translate', 'fillRect', 'rect', 'roundRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'quadraticCurveTo',
  'arc', 'ellipse', 'fill', 'stroke', 'drawImage', 'putImageData', 'setLineDash', 'fillText', 'strokeText',
];

/** `silent` methods are empty, so they themselves allocate nothing. */
export function fakeCanvas(silent = false): FakeCanvas {
  const canvas: FakeCanvas = { width: 300, height: 150, calls: [], record: false, getContext: () => g };
  const g: Record<string, unknown> = { canvas, globalAlpha: 1 };
  for (const name of METHODS) {
    g[name] = silent ? () => {} : (a?: unknown, b?: unknown, c?: unknown, d?: unknown, e?: unknown, f?: unknown) => {
      if (canvas.record) canvas.calls.push({ name, args: [a, b, c, d, e, f] });
    };
  }
  g.createRadialGradient = () => ({ addColorStop() {} });
  g.createImageData = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  g.measureText = (text: string) => ({ width: text.length * 7 });
  return canvas;
}

export function installFakes(): void {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.document = { createElement: () => fakeCanvas() };
  scope.window = { devicePixelRatio: 2, innerWidth: 844, innerHeight: 390 };
}

export const plan = (route: RunPlan['routeId'] = 'route1', seed = 7) => buildRunPlan(route, seed, false);

export function creature(id: number, kind: CreatureKind, x: number, z: number, more: Partial<CreatureInfo> = {}): CreatureInfo & { alerted: boolean; position: { x: number; z: number } } {
  return { id, kind, position: { x, y: 0, z } as never, health: 10, maxHealth: 10, alerted: false, boss: false, ...more };
}
