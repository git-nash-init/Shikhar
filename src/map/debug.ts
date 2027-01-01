/**
 * Development only; nothing in the game imports it. In a page of the dev server:
 *   await (await import('/src/map/debug.ts')).mountDebug({ mates: 3, wolves: 2, z: 300, open: true })
 */
import type { CreatureKind, GameContext } from '../core/types';
import { createMap, type MapApi, type Teammate } from './index';

export interface DebugSetup {
  mates?: number;
  hunters?: CreatureKind[];
  z?: number;
  x?: number;
  open?: boolean;
  zoom?: boolean;
  language?: 'en' | 'hi';
  lastFall?: number;
  /** Instead of a run: the preview of this route. */
  preview?: 'route1' | 'route2' | 'route3' | 'route4' | 'route5';
}

let current: MapApi | null = null;

export async function mountDebug(setup: DebugSetup = {}): Promise<Record<string, unknown>> {
  const ctx = (window as unknown as { __shikhar: GameContext }).__shikhar;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  if (setup.language) {
    ctx.save.data.settings.language = setup.language;
    ctx.events.emit('settings:changed', {});
  }
  current?.dispose();
  const map = (current = createMap(ctx));
  const parent = document.getElementById('ui')!;
  (window as unknown as Record<string, unknown>).__map = map;
  if (setup.preview) {
    const start = performance.now();
    const shown = map.preview(setup.preview, 7);
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;inset:24px;z-index:20';
    box.append(shown.element);
    parent.append(box);
    await shown.ready;
    const ms = performance.now() - start;
    await wait(400);
    return { previewMs: Math.round(ms) };
  }
  const p = ctx.player.position;
  if (setup.z !== undefined) {
    p.z = setup.z;
    p.x = ctx.world.pathCenterX(setup.z) + (setup.x ?? 0);
    p.y = ctx.world.heightAt(p.x, p.z);
    await wait(700);
  }
  const start = performance.now();
  map.mount(parent);
  const paintMs = performance.now() - start;
  if (setup.lastFall) map.setLastFall(setup.lastFall);
  const colours = ['#3fa7ff', '#b06bff', '#ffd23f'];
  const names = setup.language === 'hi' ? ['बिनोद', 'आशा', 'Lhamo'] : ['Binod', 'Asha', 'Lhamo'];
  const spots = [[7, 16], [-15, 6], [3, 170]];
  const mates: Teammate[] = spots.slice(0, setup.mates ?? 0).map(([dx, dz], i) => ({
    id: i, name: names[i], colour: colours[i], x: p.x + dx, z: p.z + dz, facing: 0, downed: i === 1,
  }));
  map.setTeammates(mates);
  const at = p.clone();
  const places = [[14, 24], [-12, -66], [22, 5]];
  (setup.hunters ?? []).forEach((kind, i) => {
    at.set(p.x + places[i % 3][0], 0, p.z + places[i % 3][1]);
    at.y = ctx.world.heightAt(at.x, at.z);
    const c = ctx.creatures.spawn(kind, at) as unknown as { alerted: boolean; state: string; hold: boolean };
    c.alerted = true;
    c.state = 'circle';
    c.hold = true;
  });
  const loop = setInterval(() => map.update(0.05), 50);
  (window as unknown as Record<string, unknown>).__mapLoop = loop;
  await wait(500);
  if (setup.open) {
    map.open();
    await wait(400);
    if (setup.zoom) document.querySelectorAll<HTMLElement>('.sk-map-large button')[1].click();
    await wait(400);
  }
  return { paintMs: Math.round(paintMs), open: map.isOpen };
}
