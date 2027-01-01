import v8 from 'node:v8';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { DangerBook } from '../../src/map/dangers';
import type { Live, RouteMap } from '../../src/map/live';
import { paintGround, runSlice, type Painted } from '../../src/map/painter';
import { readRoute } from '../../src/map/route';
import { SmallMap } from '../../src/map/small';
import { previewSource, type FeatureLike, type GroundSource } from '../../src/map/source';
import { Team } from '../../src/map/team';
import { ThreatBook } from '../../src/map/threats';
import { TerrainField } from '../../src/world/terrain';
import { creature, fakeCanvas, installFakes, plan } from './fakes';

const flat: GroundSource = { centreX: (z) => 8 * Math.sin(z / 60), heightAt: (x) => Math.abs(x) * 0.3, surfaceAt: () => 'grass', waterDepthAt: () => 0 };

beforeAll(installFakes);

function build(): RouteMap {
  const p = plan('route1');
  const route = readRoute(p, [], flat.centreX);
  const out: { painted?: Painted } = {};
  while (!runSlice(paintSteps(p, out), 1000));
  return { ...route, painted: out.painted! };
}
function paintSteps(p: ReturnType<typeof plan>, out: { painted?: Painted }) {
  return paintGround(p, flat, [], out);
}

const makeLive = (): Live => ({
  x: 0, z: 300, facing: 0.3, down: false, walked: 300, stageIndex: 0, summit: false, bossGone: false, lastFall: 320, now: 0, calm: false,
  threats: new ThreatBook(), dangers: new DangerBook(), team: new Team(),
});

describe('painting in slices', () => {
  it('stops when the time is up and goes on where it was', () => {
    let clock = 0;
    let done = 0;
    const steps = (function* () {
      for (let i = 0; i < 10; i++) {
        clock += 1;
        done++;
        yield;
      }
    })();
    expect(runSlice(steps, 3, () => clock)).toBe(false);
    expect(done).toBe(3);
    let slices = 1;
    while (!runSlice(steps, 3, () => clock)) slices++;
    expect(done).toBe(10);
    expect(slices).toBe(3);
  });

  it('is made of many small steps and finishes with a picture of the whole run', () => {
    const p = plan('route5');
    const out: { painted?: Painted } = {};
    const steps = paintSteps(p, out);
    let count = 0;
    while (!steps.next().done) {
      count++;
      if (count < 800) expect(out.painted).toBeUndefined();
    }
    expect(count).toBeGreaterThan(800);
    expect(out.painted!.height).toBeGreaterThan(3200);
    expect(out.painted!.trail.length).toBeGreaterThan(390);
  });

  it('gives a preview the same mountain as the run', () => {
    const p = plan('route2', 42);
    const found: { source?: GroundSource; features?: FeatureLike[] } = {};
    for (const step of previewSource(p, found)) void step;
    const field = new TerrainField({ seed: 42, stages: p.stages, length: p.length }).fillAll();
    for (const z of [0, 100, 520, 1000]) {
      for (const x of [-60, 0, 33]) {
        expect(found.source!.centreX(z)).toBe(field.pathCenterX(z));
        expect(found.source!.heightAt(x, z)).toBeCloseTo(field.groundAt(x, z), 4);
      }
    }
    expect(found.features!.filter((f) => f.kind === 'bridge').length).toBe(field.bridges.length);
    expect(found.features!.some((f) => f.kind === 'shrine')).toBe(true);
  });
});

describe('the small map', () => {
  it('blits one window of the picture and stamps the marks', () => {
    const canvas = fakeCanvas();
    const small = new SmallMap(canvas as unknown as HTMLCanvasElement);
    small.resize(150, 110);
    const map = build();
    canvas.record = true;
    small.draw(map, makeLive());
    const images = canvas.calls.filter((c) => c.name === 'drawImage');
    expect(images.filter((c) => c.args[0] === map.painted.canvas).length).toBe(1);
    expect(images.length).toBeLessThan(12);
  });

  it('allocates nothing while drawing', () => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const small = new SmallMap(fakeCanvas(true) as unknown as HTMLCanvasElement);
    small.resize(150, 110);
    const map = build();
    const live = makeLive();
    const mates = [
      { id: 1, name: 'Asha', colour: '#3fa7ff', x: 4, z: 310, facing: 0, downed: false },
      { id: 2, name: 'Binod', colour: '#b06bff', x: 4, z: 900, facing: 0, downed: true },
    ];
    const list = [creature(1, 'wolf', 10, 320), creature(2, 'bear', -8, 240), creature(3, 'leopard', 3, 305)];
    list[0].alerted = list[1].alerted = true;
    const run = (n: number, onto: SmallMap) => {
      for (let i = 0; i < n; i++) {
        live.z = 300 + (i % 900) * 0.5;
        live.x = (i % 40) - 20;
        live.now = i * 0.07;
        mates[0].z = live.z + 12;
        list[0].position.z = live.z + 20;
        list[1].position.z = live.z - 62;
        live.team.set(mates);
        live.threats.update(list, live.x, live.z, live.now);
        onto.draw(map, live);
      }
    };
    // The engine wraps a fraction in 16 bytes when it hands it to a canvas method; that cannot be
    // avoided by any drawing code. Counting those leaves what this code itself would allocate.
    let fractions = 0;
    const counting = fakeCanvas();
    counting.record = true;
    const counted = new SmallMap(counting as unknown as HTMLCanvasElement);
    counted.resize(150, 110);
    counting.calls.length = 0;
    const samples = 900;
    run(samples, counted);
    for (const call of counting.calls) for (const a of call.args) if (typeof a === 'number' && !Number.isInteger(a)) fractions++;
    fractions /= samples;

    run(20_000, small);
    gc();
    const before = process.memoryUsage().heapUsed;
    const rounds = 20_000;
    run(rounds, small);
    const perDraw = (process.memoryUsage().heapUsed - before) / rounds;
    expect(perDraw).toBeLessThan(fractions * 16 + 16);

    // Everything but the canvas calls: at most its three fractional arguments, never an object (64 bytes for a mark).
    gc();
    const start = process.memoryUsage().heapUsed;
    for (let i = 0; i < rounds; i++) {
      live.team.set(mates);
      live.threats.update(list, live.x, live.z, i * 0.07);
    }
    expect((process.memoryUsage().heapUsed - start) / rounds).toBeLessThan(50);
  });
});
