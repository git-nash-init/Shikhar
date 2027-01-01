#!/usr/bin/env node
/**
 * Plays the game automatically in headless Chromium, stepping it at a fixed
 * 30 Hz as fast as the machine allows (nothing is drawn except for pictures).
 *
 *   node scripts/playtest.mjs walk --routes route1,route3 --seeds 7,21   every trail, nothing hurts
 *   node scripts/playtest.mjs runs --route route1 --style new --count 6  damage, stones and pace
 *   node scripts/playtest.mjs soak                                        five runs in a row, leak check
 *   node scripts/playtest.mjs budget                                      frame cost in a fight on each tier
 *   node scripts/playtest.mjs campaign --count 4                          runs with upgrades bought in between, to the first summit
 *   node scripts/playtest.mjs cost --scenes walk,fight                    time per frame and share of the drawing, busiest moments
 *   node scripts/playtest.mjs stutter --quality low                       what is built or compiled after the run has started
 *   node scripts/playtest.mjs progress                                    whole runs, and what each one changed in the save
 *   node scripts/playtest.mjs pieces --kinds stampede --times 1,3,5       pictures of a set piece while it runs
 *   node scripts/playtest.mjs hazards --kinds thinIce --biome ruins       pictures of obstacles, at rest and warning
 *   node scripts/playtest.mjs boss                                        pictures of the fight at the shrine, phase by phase
 *   node scripts/playtest.mjs portraits --kinds wolf,yeti --hours 13,22 --poses idle,windup   creatures close up
 *
 * Or import { open } and write a scenario: page.evaluate(() => __bot.play({ until: 200 })).
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));

/** The kinds of player the balance runs imitate. */
export const STYLES = {
  // Finds the buttons, but reacts to half of what is coming.
  new: { react: 0.75, avoid: 0.6, fight: true, dodge: 0.4, tools: true, herbs: 5, sprint: false },
  careful: { react: 1, avoid: 0.95, fight: true, dodge: 0.85, tools: true, herbs: 12, sprint: false },
  careless: { react: 0.3, avoid: 0.2, fight: false, dodge: 0, tools: false, herbs: 0, sprint: true },
};

export async function open({ query = 'debug=1&mute=1', size = [844, 390] } = {}) {
  const server = await createServer({ server: { port: 5900 + Math.floor(Math.random() * 90), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript({ path: resolve(here, 'playtest-bot.js') });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shikhar && !document.getElementById('boot-splash'), null, { polling: 200 });
  const game = {
    page, problems,
    async start(route, seed) {
      await page.evaluate(async ([r, s]) => {
        __bot.frames(1);
        __bot.log.length = 0;
        await __shikhar.flow.startRun(r, { seed: s });
        if (__shikhar.gameplay.run?.plan.seed !== s) throw new Error(`the run did not start: state ${__shikhar.flow.state}/${__shikhar.flow.runOverPhase}, busy ${__shikhar.flow.busy}, seed ${__shikhar.gameplay.run?.plan.seed} instead of ${s}`);
        __bot.frames(3);
      }, [route, seed]);
    },
    play: (options) => page.evaluate((o) => __bot.play(o), options),
    /** Hides or shows everything but the 3D view, for pictures. */
    hud: (on) => page.evaluate((v) => {
      for (const el of document.body.querySelectorAll('*')) {
        if (el.tagName !== 'CANVAS' && !el.querySelector('canvas') && !['SCRIPT', 'STYLE'].includes(el.tagName)) el.style.visibility = v ? '' : 'hidden';
      }
    }, on),
    /** Draws a few frames (post effects need more than one) and saves the picture. */
    async shot(name, frames = 3) {
      await page.evaluate((n) => {
        __bot.draw = true;
        __bot.frames(n);
        __bot.draw = false;
      }, frames);
      const path = resolve('shots', `${name}.png`);
      mkdirSync(dirname(path), { recursive: true });
      await page.screenshot({ path });
      return path;
    },
    /** Keeps the game going while the flow's own timers run in real time. */
    async until(condition, ms = 60_000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await page.evaluate(`(() => { __bot.frames(5); return !!(${condition}); })()`)) return true;
        await page.waitForTimeout(60);
      }
      return false;
    },
    async close() {
      await browser.close();
      await server.close();
    },
  };
  return game;
}

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);

async function walk() {
  const game = await open({ query: `debug=1&mute=1&god=1&quality=${opt('quality', 'low')}` });
  for (const route of opt('routes', 'route1,route2,route3,route4,route5').split(',')) {
    for (const seed of opt('seeds', '7,21').split(',').map(Number)) {
      await game.start(route, seed);
      const r = await game.play({ sample: 2, frames: 30_000, sprint: args.includes('--sprint') });
      const log = await game.page.evaluate(() => __bot.log);
      const count = (type) => log.filter((e) => e.type === type).length;
      const kinds = [...new Set(log.filter((e) => e.type === 'spawned').map((e) => e.kind))];
      const air = r.samples.filter((s) => Math.abs(s.air) > 0.25 && !['jump', 'fall'].includes(s.state));
      console.log(`${route} seed ${seed}: z ${r.z}, ${r.elapsed}s, checkpoints ${count('checkpoint')}, stages ${count('stage')}, summit ${count('summit')}, stuck ${JSON.stringify(r.stuck)}, off ground ${JSON.stringify(air.slice(0, 5))}`);
      console.log(`   creatures ${kinds.join(' ')} | obstacles ${[...new Set(log.filter((e) => e.type === 'hazard').map((e) => e.kind))].join(' ')} | deepest water ${Math.max(...r.samples.map((s) => s.depth))}`);
      await game.until(`__shikhar.flow.runOverPhase === 'results' || __shikhar.flow.state === 'run'`, 4000);
    }
  }
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

async function runs() {
  const route = opt('route', 'route1');
  const style = opt('style', 'new');
  const upgrades = JSON.parse(opt('upgrades', '{}'));
  const game = await open({ query: 'debug=1&mute=1&quality=low' });
  await game.page.evaluate((u) => Object.assign(__shikhar.save.data.upgrades, u), upgrades);
  const rows = [];
  for (let i = 0; i < Number(opt('count', '6')); i++) {
    const seed = Number(opt('seed', '100')) + i * 17;
    await game.start(route, seed);
    const r = await game.play({ ...STYLES[style], seed: seed + 5, frames: 30_000 });
    const log = await game.page.evaluate(() => __bot.log);
    await game.until(`__shikhar.flow.runOverPhase !== 'none' && __shikhar.flow.state === 'runOver'`, 8000);
    await game.page.evaluate(() => __shikhar.flow.declineRevive());
    await game.until(`__shikhar.flow.runOverPhase === 'results'`, 8000);
    const result = await game.page.evaluate(() => __shikhar.flow.lastResult);
    if (args.includes('--falls')) for (const e of log.filter((x) => x.trail)) console.log(`   fell at ${Math.round(e.z)}: ${e.trail}`);
    const perStage = {};
    for (const e of log.filter((x) => x.type === 'damage')) {
      const s = Math.floor(e.z / 400);
      (perStage[s] ??= {})[e.source] = Math.round((perStage[s][e.source] ?? 0) + e.amount);
    }
    const stageTimes = log.filter((x) => x.type === 'stage').map((x) => Math.round(x.t - log.find((y) => y.type === 'stage').t));
    rows.push(result);
    const pieces = log.filter((x) => x.type === 'pieceEnd').map((x) => `${x.kind}@${Math.round(x.z)}:${x.survived ? 'ok' : 'hit'}`);
    const first = log.find((x) => x.type === 'piece');
    const from = log.find((x) => x.type === 'stage')?.t ?? 0;
    console.log(`   set pieces ${pieces.join(' ') || '-'}, first at ${first ? Math.round(first.t - from) : '-'} s, close calls ${log.filter((x) => x.type === 'close').length}, score ${result?.score}`);
    console.log(`${route} ${style} seed ${seed}: ${result?.outcome} ${result?.cause ?? ''} at ${Math.round(result?.distance ?? r.z)} m, ${Math.round(result?.elapsed ?? r.elapsed)}s, stones ${result?.stones}, kills ${result?.kills}, hp ${Math.round(r.hp)}, warmth ${Math.round(r.warm)}, stage starts ${stageTimes.join('/')}, stuck ${r.stuck.length}, damage ${JSON.stringify(perStage)}`);
  }
  const mean = (f) => Math.round(rows.reduce((a, r) => a + f(r), 0) / rows.length);
  console.log(`mean: ${mean((r) => r.distance)} m, ${mean((r) => r.elapsed)} s, ${mean((r) => r.stones)} stones, ${rows.filter((r) => r.outcome === 'summit').length}/${rows.length} summits`);
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

async function soak() {
  const game = await open({ query: `debug=1&mute=1&quality=${opt('quality', 'medium')}` });
  const measure = (label) =>
    game.page.evaluate((l) => {
      __bot.draw = true;
      __bot.frames(3);
      __bot.draw = false;
      let objects = 0;
      __shikhar.render.scene.traverse(() => objects++);
      const { geometries, textures } = __shikhar.render.renderer.info.memory;
      return `${l}: geometries ${geometries}, textures ${textures}, objects ${objects}, programs ${__shikhar.render.renderer.info.programs?.length}`;
    }, label);
  console.log(await measure('menu at start'));
  for (const [i, [route, end]] of [['route1', 'die'], ['route1', 'die'], ['route1', 'summit'], ['route3', 'summit'], ['route5', 'die'], ['route2', 'die']].entries()) {
    await game.start(route, 40 + i);
    await measure('');
    await game.play({ until: 90, fight: true, frames: 1500 });
    console.log(await measure(`run ${i + 1} ${route} under way`));
    await game.page.evaluate((kind) => {
      if (kind === 'die') __shikhar.gameplay.damagePlayer(9999, 'cold');
      else {
        // The shrine is guarded; the summit itself is what matters here.
        __shikhar.debug.god = true;
        __bot.teleport(__shikhar.gameplay.run.plan.length - 20);
      }
    }, end);
    await game.until(`__shikhar.flow.state === 'runOver' && __shikhar.flow.runOverPhase !== 'none'`);
    await game.page.evaluate(() => {
      __shikhar.debug.god = false;
      __shikhar.flow.declineRevive();
    });
    await game.until(`__shikhar.flow.runOverPhase === 'results'`);
    if (i % 2) {
      await game.page.evaluate(() => __shikhar.flow.toCamp());
      console.log(await measure('camp'));
    }
  }
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

async function budget() {
  for (const tier of opt('tiers', 'low,medium,high').split(',')) {
    const game = await open({ query: `debug=1&mute=1&god=1&quality=${tier}` });
    for (const [route, seed, kinds, z] of [
      ['route1', 7, ['wolf', 'wolf', 'wolf', 'bear'], 480], ['route3', 7, ['guardian', 'guardian', 'wolf', 'wolf'], 560], ['route5', 21, ['wraith', 'wraith', 'crawler', 'crawler', 'crawler', 'crawler', 'yeti'], 1250],
    ]) {
      await game.start(route, seed);
      const s = await game.page.evaluate(([list, at]) => {
        const { creatures, player, world, render } = __shikhar;
        __bot.teleport(at);
        __bot.frames(30);
        list.forEach((kind, i) => {
          const p = player.position.clone();
          p.z += 6 + (i % 3) * 2;
          p.x += (i - list.length / 2) * 2.2;
          p.y = world.heightAt(p.x, p.z);
          creatures.spawn(kind, p, { difficulty: 0.5 });
        });
        __bot.frames(40);
        let worst = { drawCalls: 0, triangles: 0 };
        __bot.draw = true;
        for (let i = 0; i < 4; i++) {
          __bot.frames(6);
          const now = render.getStats();
          worst = { ...now, drawCalls: Math.max(worst.drawCalls, now.drawCalls), triangles: Math.max(worst.triangles, now.triangles) };
        }
        // The same view without the creatures: the difference is their share.
        const hidden = [];
        render.scene.traverse((o) => { if (o.visible && o.name.startsWith('creature:')) hidden.push(o); });
        const before = render.getStats();
        for (const o of hidden) o.layers.disableAll();
        render.render(0.0001);
        const after = render.getStats();
        for (const o of hidden) o.layers.enable(0);
        worst.creatures = { calls: before.drawCalls - after.drawCalls, triangles: before.triangles - after.triangles };
        __bot.draw = false;
        return worst;
      }, [kinds, z]);
      await game.shot(`budget-${tier}-${route}`, 1);
      console.log(tier, route, z, JSON.stringify(s));
    }
    await game.close();
  }
}

/**
 * Time per frame of the creatures and of the gameplay with the CPU slowed down, and what they add to
 * the drawing at the worst moment of each scene. Times exclude drawing.
 */
async function cost() {
  const scenes = opt('scenes', 'walk,fight,herd,stampede,avalanche,boss').split(',');
  const tier = opt('quality', 'low');
  const throttle = Number(opt('throttle', '4'));
  for (const scene of scenes) {
    const piece = { stampede: 'stampede', avalanche: 'avalancheChase', rockslide: 'rockslide', ice: 'iceBreakup', blizzard: 'blizzardFront', bridge: 'bridgeCollapse' }[scene];
    const route = { rockslide: 'route2', blizzard: 'route4' }[scene] ?? 'route1';
    const game = await open({ query: `debug=1&mute=1&god=1&quality=${tier}${piece ? `&setpiece=${piece}` : ''}` });
    await game.start(route, 7);
    const cdp = await game.page.context().newCDPSession(game.page);
    await game.page.evaluate(() => {
      const { gameplay, creatures } = __shikhar;
      const times = (window.__times = { gameplay: [], creatures: [], on: false });
      for (const [name, module] of [['gameplay', gameplay], ['creatures', creatures]]) {
        const update = module.update.bind(module);
        module.update = (dt) => {
          const from = performance.now();
          update(dt);
          if (times.on) times[name].push(performance.now() - from);
        };
      }
    });
    const ready = await game.page.evaluate((what) => {
      const { creatures, player, world, gameplay } = __shikhar;
      const put = (list) => {
        list.forEach((kind, i) => {
          const p = player.position.clone();
          p.z += 6 + (i % 3) * 2;
          p.x += (i - list.length / 2) * 2.2;
          p.y = world.heightAt(p.x, p.z);
          creatures.spawn(kind, p, { difficulty: 0.5 });
        });
      };
      if (what === 'fight' || what === 'herd') {
        __bot.teleport(480);
        __bot.frames(20);
        creatures.clear();
        put(what === 'fight' ? ['wolf', 'wolf', 'bear'] : ['wolf', 'wolf', 'wolf', 'wolf', 'crawler', 'crawler', 'crawler', 'bear']);
        __bot.frames(20);
      } else if (what === 'boss') {
        __bot.teleport(gameplay.run.plan.length - 40);
        __bot.frames(150);
        const boss = creatures.list().find((c) => c.boss);
        if (boss) boss.health = boss.maxHealth * 0.3;
      } else if (what !== 'walk') {
        const at = __shikharGameplay.layout.setPieces[0]?.z;
        if (at === undefined) return false;
        __bot.teleport(at - 32);
        __bot.frames(20);
        __bot.play({ frames: 700, until: at + 0.2, react: 1 });
        __bot.frames(10);
      } else __bot.frames(60);
      return true;
    }, scene);
    if (!ready) {
      console.log(`${tier} ${scene}: no place for it`);
      await game.close();
      continue;
    }
    // Once to let the browser compile the code, then measured.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    let worst = { calls: 0, triangles: 0, total: '' };
    for (let k = 0; k < 14; k++) {
      await game.page.evaluate(([warm, what]) => {
        __times.on = !warm;
        __bot.play({ frames: 24, react: 1, avoid: 1, fight: false, dodge: what === 'boss' ? 1 : 0 });
        __times.on = false;
      }, [k < 2, scene]);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const share = await game.page.evaluate(() => {
        const { render } = __shikhar;
        const mine = [render.scene.getObjectByName('creatures'), __shikharGameplay.root];
        // Counted at each draw, the shadow passes included.
        let calls = 0;
        let triangles = 0;
        const count = function (_r, _s, _c, geometry) {
          const n = Math.min(geometry.index ? geometry.index.count : geometry.attributes.position.count, geometry.drawRange.count);
          calls++;
          triangles += (n / 3) * (this.isInstancedMesh ? this.count : geometry.isInstancedBufferGeometry ? geometry.instanceCount : 1);
        };
        const shadow = function (r, s, camera, _light, geometry) {
          count.call(this, r, s, camera, geometry);
        };
        for (const root of mine) root.traverse((o) => {
          if (o.isMesh) [o.onAfterRender, o.onAfterShadow] = [count, (...a) => shadow.call(o, a[0], a[2], a[3], a[5], a[4])];
        });
        __bot.draw = true;
        __bot.frames(1);
        __bot.draw = false;
        const all = render.getStats();
        return { calls, triangles, total: `${all.drawCalls} calls ${Math.round(all.triangles / 1000)}k` };
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
      worst = { calls: Math.max(worst.calls, share.calls), triangles: Math.max(worst.triangles, share.triangles), total: share.triangles >= worst.triangles ? share.total : worst.total };
    }
    const times = await game.page.evaluate(() => {
      const of = (list) => {
        const sorted = [...list].sort((a, b) => a - b);
        const mean = list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
        // The machine is shared: the calmest third of the half-seconds says what the work itself costs.
        const blocks = [];
        for (let i = 0; i + 12 <= list.length; i += 12) blocks.push(list.slice(i, i + 12).reduce((x, y) => x + y, 0) / 12);
        const calm = blocks.sort((x, y) => x - y).slice(0, Math.ceil(blocks.length / 3));
        return `${(calm.reduce((x, y) => x + y, 0) / Math.max(1, calm.length)).toFixed(2)} calm ${mean.toFixed(2)} mean ${sorted[sorted.length >> 1]?.toFixed(2)} median ${sorted[Math.floor(sorted.length * 0.95)]?.toFixed(2)} p95`;
      };
      return { gameplay: of(__times.gameplay), creatures: of(__times.creatures), alive: __shikhar.creatures.list().length };
    });
    console.log(`${tier} ${scene.padEnd(9)} creatures ${times.creatures} | gameplay ${times.gameplay} | adds ${worst.calls} calls ${(worst.triangles / 1000).toFixed(1)}k triangles (whole frame ${worst.total}) | ${times.alive} alive`);
    await game.close();
  }
}

/** Walks a route with drawing on and lists what is built, uploaded or compiled after the start. */
async function stutter() {
  const tier = opt('quality', 'low');
  for (const scene of opt('scenes', 'walk,boss').split(',')) {
    const game = await open({ query: `debug=1&mute=1&god=1&quality=${tier}`, size: [300, 140] });
    // As in the real game, the first frames are drawn: they warm everything up behind the loading screen.
    await game.page.evaluate(() => void (__bot.draw = true));
    await game.start(opt('route', 'route1'), Number(opt('seed', '7')));
    const r = await game.page.evaluate((what) => {
      const { render, player, gameplay, creatures } = __shikhar;
      const roots = () => [render.scene.getObjectByName('creatures'), __shikharGameplay.root];
      const seen = new Set();
      const collect = () => {
        const fresh = [];
        for (const root of roots()) root?.traverse((o) => {
          for (const thing of [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material])]) {
            if (!thing || seen.has(thing.uuid)) continue;
            seen.add(thing.uuid);
            fresh.push(`${thing.type}${thing.name ? `(${thing.name})` : ''} of ${o.name || o.parent?.name || o.type}`);
          }
        });
        return fresh;
      };
      __bot.draw = true;
      // What the loading screen hides.
      __bot.frames(6);
      collect();
      const at = () => ({ programs: render.renderer.info.programs.length, ids: Math.max(...render.renderer.info.programs.map((p) => p.id)), geometries: render.renderer.info.memory.geometries, textures: render.renderer.info.memory.textures });
      if (what === 'boss') {
        __bot.teleport(gameplay.run.plan.length - 75);
        // The world of the new place, not the fight.
        for (let i = 0; i < 4; i++) __bot.frames(1);
      }
      const start = at();
      let last = start;
      const built = [];
      const programs = [];
      const times = [];
      // Which part of the game a slow frame was spent in.
      // How a new program differs from the most similar one that was there.
      const nearest = (q) => {
        const parts = q.cacheKey.split(',');
        let best = null;
        for (const key of keys) {
          const other = key.split(',');
          if (other[0] !== parts[0] || other.length !== parts.length) continue;
          const off = parts.map((v, k) => (v === other[k] ? '' : `${k}: ${other[k].slice(-24)} -> ${v.slice(-24)}`)).filter(Boolean);
          if (!best || off.length < best.length) best = off;
        }
        return best ? `[${best.join('; ')}]` : '[new kind]';
      };
      const spent = {};
      for (const name of ['gameplay', 'creatures', 'player', 'world', 'ui', 'render']) {
        const module = __shikhar[name];
        const key = name === 'render' ? 'render' : 'update';
        const real = module[key];
        if (typeof real !== 'function') continue;
        module[key] = function (...args) {
          const t = performance.now();
          real.apply(this, args);
          spent[name] = (spent[name] ?? 0) + performance.now() - t;
        };
      }
      const gl = render.renderer.getContext();
      const pixel = new Uint8Array(4);
      const keys = new Set(render.renderer.info.programs.map((p) => p.cacheKey));
      for (let i = 0; i < (what === 'boss' ? 1000 : 2700); i++) {
        const from = performance.now();
        for (const name in spent) spent[name] = 0;
        const boss = creatures.list().find((c) => c.boss);
        // Through all three phases.
        if (what === 'boss' && boss && i % 300 === 299) boss.health = Math.max(1, boss.health - boss.maxHealth * 0.34);
        const p = __bot.play({ frames: 1, fight: what !== 'boss', react: 1, avoid: 1, dodge: 1 });
        const most = Object.entries(spent).sort((a, b) => b[1] - a[1])[0];
        times.push([performance.now() - from, player.position.z, most ? `${most[0]} ${most[1].toFixed(0)}` : '']);
        // Untimed: lets the software renderer catch up, or its backlog lands on some later frame.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        const now = at();
        for (const name of collect()) built.push(`${Math.round(player.position.z)} m: ${name}`);
        if (now.ids > last.ids) programs.push(`${Math.round(player.position.z)} m: ${render.renderer.info.programs.filter((q) => q.id > last.ids).map((q) => `${q.type}${q.name ? ` ${q.name}` : ''} ${nearest(q)}`).join(', ')}`);
        for (const q of render.renderer.info.programs) keys.add(q.cacheKey);
        last = now;
        if (__shikhar.flow.state !== 'run' || p.z > gameplay.run.plan.length - 30) break;
      }
      const sorted = times.map((t) => t[0]).sort((a, b) => a - b);
      const median = sorted[sorted.length >> 1];
      return {
        frames: times.length, median, p99: sorted[Math.floor(sorted.length * 0.99)], start, end: last, built, programs,
        long: times.filter((t) => t[0] > 50).length, slow: times.filter((t) => t[0] > median + 30).length,
        worst: [...times].sort((a, b) => b[0] - a[0]).slice(0, 5).map(([ms, z, part]) => `${ms.toFixed(0)} ms at ${Math.round(z)} m (${part})`),
      };
    }, scene);
    console.log(`${tier} ${scene}: ${r.frames} frames, main thread median ${r.median.toFixed(1)} ms, p99 ${r.p99.toFixed(1)}, over 50 ms: ${r.long}, 30 ms over the median: ${r.slow}, worst ${r.worst.join(', ')}`);
    console.log(`   built after the start: ${r.built.length}`, r.built.slice(0, 40));
    console.log(`   shaders compiled after the start: ${r.programs.length}`, r.programs);
    console.log(`   geometries ${r.start.geometries} -> ${r.end.geometries}, textures ${r.start.textures} -> ${r.end.textures}`);
    if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].filter((p) => !p.includes('ReadPixels')).slice(0, 8));
    await game.close();
  }
}

/** One player's first weeks: runs in a row, spending the stones between them, until a summit. */
async function campaign() {
  const route = opt('route', 'route1');
  const style = opt('style', 'new');
  const firsts = [];
  for (let player = 0; player < Number(opt('count', '4')); player++) {
    const game = await open({ query: 'debug=1&mute=1&quality=low' });
    let summit = 0;
    const story = [];
    for (let i = 1; i <= Number(opt('max', '9')) && !summit; i++) {
      const seed = 1000 + player * 131 + i * 17;
      await game.start(route, seed);
      await game.play({ ...STYLES[style], seed, frames: 30_000 });
      await game.until(`__shikhar.flow.runOverPhase !== 'none' && __shikhar.flow.state === 'runOver'`, 8000);
      await game.page.evaluate(() => __shikhar.flow.declineRevive());
      await game.until(`__shikhar.flow.runOverPhase === 'results'`, 8000);
      const r = await game.page.evaluate(() => {
        const { flow, gameplay, save } = __shikhar;
        // Spends like someone who wants to get further: health, axe and coat first.
        const order = ['vitality', 'sharpAxe', 'warmCoat', 'teaFlask', 'ironLungs', 'flarePouch', 'lanternOil', 'luckyCharm', 'sheruTraining'];
        for (let k = 0; k < 20; k++) {
          const cost = Object.fromEntries(gameplay.meta.listUpgrades().map((u) => [u.id, u.cost ?? Infinity]));
          const pick = order.filter((id) => (cost[id] ?? Infinity) <= save.data.stones)
            .sort((a, b) => cost[a] + order.indexOf(a) * 12 - cost[b] - order.indexOf(b) * 12)[0];
          if (!pick || !gameplay.meta.buyUpgrade(pick)) break;
        }
        return { ...flow.lastResult, upgrades: { ...save.data.upgrades } };
      });
      story.push(`${Math.round(r.distance)}m/${Math.round(r.elapsed)}s/${r.cause ?? r.outcome}`);
      if (r.outcome === 'summit') summit = i;
    }
    firsts.push(summit);
    console.log(`player ${player + 1}: first summit ${summit ? `on run ${summit}` : 'not reached'} | ${story.join('  ')}`);
    await game.close();
  }
  console.log(`first summits: ${firsts.join(', ')}`);
}

/** The fight at the shrine, with a picture of the entrance, each phase and the end. */
async function boss() {
  const game = await open({ query: `debug=1&mute=1&quality=${opt('quality', 'medium')}` });
  await game.start(opt('route', 'route1'), Number(opt('seed', '7')));
  await game.hud(args.includes('--hud'));
  await game.page.evaluate(() => {
    const { gameplay } = __shikhar;
    __bot.teleport(gameplay.run.plan.length - 62);
    __bot.frames(20);
  });
  const step = (frames) => game.page.evaluate((n) => {
    const { creatures, gameplay, flow } = __shikhar;
    // Kept alive: this shows the fight, it does not judge the player.
    for (let i = 0; i < n && flow.state === 'run'; i += 6) {
      if (__shikhar.vitals.health < 60) gameplay.healPlayer(60);
      __bot.play({ frames: 6, fight: true, dodge: 0.7, react: 1, avoid: 1 });
    }
    const y = creatures.list().find((c) => c.kind === 'yeti' && c.boss);
    return { state: flow.state, t: +__shikhar.clock.now.toFixed(1), boss: y ? { hp: Math.round(y.health), of: y.maxHealth, state: y.state, attack: y.attack?.id, phase: y.phase } : null, hp: Math.round(__shikhar.vitals.health) };
  }, frames);
  let shots = 0;
  const seen = new Set();
  for (let i = 0; i < 260; i++) {
    const s = await step(6);
    const key = s.boss ? (s.boss.state === 'windup' || s.boss.state === 'travel' || s.boss.state === 'active' ? `${s.boss.phase}-${s.boss.attack}-${s.boss.state}` : s.boss.state === 'alert' ? `${s.boss.phase}-alert` : '') : s.state === 'run' ? 'gone' : s.state;
    if (key && !seen.has(key) && shots < 30) {
      seen.add(key);
      shots++;
      console.log(key, JSON.stringify(s), await game.shot(`boss-${key}`, 2));
    }
    if (s.state !== 'run') break;
  }
  console.log(JSON.stringify(await game.page.evaluate(() => __bot.log.filter((e) => ['cinematic', 'close', 'damage', 'died', 'summit', 'end', 'piece', 'pieceEnd'].includes(e.type)))));
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].filter((p) => !p.includes('ReadPixels')).slice(0, 8));
  await game.close();
}

/** Dies at once, then starts again: the second run must be playable like the first. */
async function again() {
  const game = await open({ query: 'debug=1&mute=1&quality=low' });
  const look = () => game.page.evaluate(() => {
    const { player, flow, input, clock } = __shikhar;
    return JSON.stringify({ z: +player.position.z.toFixed(1), state: player.state, flow: flow.state, move: input.move, clock: +clock.now.toFixed(1), scale: __shikhar.feel.timeScale, down: __shikhar.gameplay.run?.down });
  });
  for (let i = 0; i < 3; i++) {
    await game.start('route1', 100 + i);
    await game.play({ frames: 240, fight: false });
    console.log(`run ${i + 1} after 8 s`, await look());
    await game.page.evaluate(() => {
      const { gameplay } = __shikhar;
      for (let k = 0; k < 400 && !gameplay.run.down; k++) {
        gameplay.damagePlayer(400, 'wolf');
        __bot.frames(5);
      }
    });
    await game.until(`__shikhar.flow.runOverPhase !== 'none' && __shikhar.flow.state === 'runOver'`, 8000);
    await game.page.evaluate(() => __shikhar.flow.declineRevive());
    await game.until(`__shikhar.flow.runOverPhase === 'results'`, 8000);
  }
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].filter((p) => !p.includes('ReadPixels')).slice(0, 8));
  await game.close();
}

/** Every obstacle of a kind on a route, seen from just before it. */
async function hazards() {
  const kinds = opt('kinds', 'ropeBridge,crevasse,rockfall,avalanche,thinIce,icicles,spikeTrap,riverCurrent').split(',');
  const wanted = Number(opt('count', '1'));
  const biome = opt('biome', '');
  const quality = opt('quality', 'low');
  for (const route of opt('routes', 'route1,route3,route5').split(',')) {
    if (!kinds.length) break;
    const game = await open({ query: `debug=1&mute=1&god=1&quality=${quality}`, size: [640, 340] });
    await game.start(route, Number(opt('seed', '7')));
    await game.hud(false);
    for (const kind of [...kinds]) {
      const places = await game.page.evaluate(([k, b]) => __shikharGameplay.hazards.list
        .map((h, i) => ({ i, z: h.place.z, size: h.place.size, kind: h.kind, biome: __shikhar.world.biomeAt(h.position.x, h.position.z) }))
        .filter((h) => h.kind === k && (!b || h.biome === b)), [kind, biome]);
      if (!places.length) continue;
      kinds.splice(kinds.indexOf(kind), 1);
      for (const h of places.slice(0, wanted)) {
        const name = `hazard-${quality}-${kind}-${h.biome}-${Math.round(h.z)}`;
        await game.page.evaluate((to) => {
          __bot.teleport(to);
          __bot.frames(24);
        }, h.z - Math.min(h.size, 7) - 5);
        console.log(await game.shot(name, 3));
        // Walk up until it stirs, then half a second (or --after) into the warning.
        const stirred = await game.page.evaluate(([i, after]) => {
          const it = __shikharGameplay.hazards.list[i];
          for (let f = 0; f < 240 && it.phase === 'idle'; f++) __bot.play({ frames: 1, react: 0, avoid: 0 });
          const phase = it.phase;
          if (phase !== 'idle') __bot.frames(Math.round(after * 30));
          return `${phase} -> ${it.phase}`;
        }, [h.i, Number(opt('after', '0.6'))]);
        console.log(await game.shot(`${name}-warning`, 2), stirred);
      }
    }
    if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].filter((p) => !p.includes('ReadPixels')).slice(0, 8));
    await game.close();
  }
}

/** Pictures of a set piece while it runs. */
async function pieces() {
  const where = { avalancheChase: 'route1', stampede: 'route1', bridgeCollapse: 'route1', rockslide: 'route2', iceBreakup: 'route1', blizzardFront: 'route4' };
  for (const kind of opt('kinds', Object.keys(where).join(',')).split(',')) {
    const game = await open({ query: `debug=1&mute=1&god=1&quality=${opt('quality', 'medium')}&setpiece=${kind}` });
    await game.start(where[kind], Number(opt('seed', '7')));
    const z = await game.page.evaluate(() => __shikharGameplay.layout.setPieces[0]?.z ?? null);
    if (z === null) {
      console.log(`${kind}: no place on ${where[kind]}`);
      await game.close();
      continue;
    }
    await game.page.evaluate((at) => {
      __bot.teleport(at - 32);
      __bot.frames(20);
      __bot.play({ frames: 700, until: at + 0.2, react: 1 });
    }, z);
    await game.hud(args.includes('--hud'));
    await game.page.evaluate((view) => {
      const { player, render, world } = __shikhar;
      // The danger often comes from behind: look back past the hero at it.
      if (view === 'game') return;
      const s = view === 'back' ? 1 : -1;
      const eye = player.position.clone();
      __bot.camera = () => {
        const p = player.position;
        eye.set(p.x + 2.2, 0, p.z + 6.5 * s);
        if (view === 'high') {
          render.camera.position.set(p.x + 5, p.y + 6, p.z + 8);
          render.camera.lookAt(p.x - 1, p.y, p.z - 5);
          render.camera.updateMatrixWorld();
          return;
        }
        eye.y = Math.max(world.heightAt(eye.x, eye.z) + 1.2, p.y + 1.7);
        render.camera.position.copy(eye);
        eye.set(p.x, p.y + 1.6, p.z - 9 * s);
        render.camera.lookAt(eye);
        render.camera.updateMatrixWorld();
      };
    }, opt('view', 'game'));
    let last = 0;
    for (const at of opt('times', '1,3,5,7,9').split(',').map(Number)) {
      const state = await game.page.evaluate(([steps, react]) => {
        __bot.play({ frames: steps, react });
        const c = __shikharGameplay.pieces.current;
        return { time: c && +c.time.toFixed(1), z: +__shikhar.player.position.z.toFixed(1), danger: c && +c.danger.toFixed(2), weather: `${__shikhar.world.weather.kind} ${__shikhar.world.weather.intensity.toFixed(2)} ${Math.round(__shikhar.world.weather.visibility)} m` };
      }, [Math.round((at - last) * 30), Number(opt('react', '1'))]);
      last = at;
      const picture = await game.shot(`piece-${kind}-${opt('view', 'game')}-${at}`, 3);
      const cost = await game.page.evaluate(() => {
        __bot.draw = true;
        __bot.frames(1);
        __bot.draw = false;
        const { drawCalls, triangles } = __shikhar.render.getStats();
        return `${drawCalls} calls ${Math.round(triangles / 1000)}k`;
      });
      console.log(kind, at, JSON.stringify(state), cost, picture);
    }
    console.log(JSON.stringify(await game.page.evaluate(() => __bot.log.filter((e) => ['piece', 'pieceEnd', 'cinematic', 'close', 'damage'].includes(e.type)))));
    if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].filter((p) => !p.includes('ReadPixels')).slice(0, 8));
    await game.close();
  }
}

/** Close-ups of single creatures, side on and three-quarter, by day and by night. */
async function portraits() {
  const quality = opt('quality', 'high');
  const game = await open({ query: `debug=1&mute=1&god=1&creaturetest=1&snap=1&quality=${quality}`, size: [640, 420] });
  await game.start(opt('route', 'route1'), 7);
  await game.hud(false);
  await game.page.evaluate((z) => {
    __bot.teleport(z);
    __bot.frames(10);
  }, Number(opt('z', '40')));
  for (const hour of opt('hours', '13').split(',').map(Number)) {
    for (const kind of opt('kinds', 'yeti,bear,wolf,crawler,leopard,wraith,yak,guardian').split(',')) {
      for (const poseName of opt('poses', 'idle').split(',')) {
        await game.page.evaluate(([k, p, h, turn, zoom, face]) => {
          const { render, player, world, creatures } = __shikhar;
          const env = { timeOfDay: h, weather: { ...world.weather, kind: h > 24 ? 'blizzard' : world.weather.kind, intensity: h > 24 ? 0.9 : world.weather.intensity }, biome: world.biomeAt(player.position.x, player.position.z) };
          env.timeOfDay = h % 24;
          if (h > 24) env.weather.visibility = 70;
          __bot.setEnv ??= render.setEnvironment.bind(render);
          render.setEnvironment = () => {};
          __creatures.lineup(p);
          const c = creatures.list().find((x) => x.kind === k);
          c.toHeroX = 0;
          c.toHeroZ = -9;
          for (const other of [...creatures.list()]) if (other !== c) other.position.z -= 300;
          c.position.x = player.position.x;
          c.position.z = player.position.z + 9;
          c.position.y = world.heightAt(c.position.x, c.position.z);
          c.heading = Math.PI + turn;
          player.object.visible = false;
          const tall = c.def.height * (c.boss ? 1.12 : 1);
          const size = Math.max(tall, c.def.halfLength * 2.2) * zoom;
          const eye = c.position.clone();
          eye.y += tall * 0.62 + 0.25;
          eye.z -= size * 1.75 + 0.3;
          const look = c.position.clone();
          look.y += tall * 0.5;
          if (face) {
            // Close on the head, wherever the pose carries it.
            const bones = [];
            render.scene.traverse((o) => { if (o.isSkinnedMesh && o.name === `creature:${k}` && o.visible) bones.push(o); });
            __bot.camera = () => {
              const mesh = bones.find((o) => Math.abs(o.position.z - c.position.z) < 1) ?? bones[0];
              if (!mesh) return;
              const names = { wraith: 4, crawler: 3 };
              const v = mesh.userData.rig.jointAt((names[k] ?? 5) - 1, eye.clone());
              const e = { 12: v.x, 13: v.y, 14: v.z };
              const d = face * (tall ** 0.5);
              render.camera.position.set(e[12] - Math.sin(c.heading - 0.5) * -d, e[13] + 0.05 + d * 0.12, e[14] + Math.cos(c.heading - 0.5) * d);
              render.camera.lookAt(e[12] + Math.sin(c.heading) * 0.1, e[13] + 0.03, e[14] + Math.cos(c.heading) * 0.1);
              render.camera.updateMatrixWorld();
            };
            __bot.setEnv(env);
            __bot.frames(14);
            return;
          }
          __bot.camera = () => {
            render.camera.position.copy(eye);
            render.camera.lookAt(look);
            render.camera.updateMatrixWorld();
          };
          __bot.setEnv(env);
          __bot.frames(14);
        }, [kind, poseName, hour, Number(opt('turn', '0.75')), Number(opt('zoom', '1')), Number(opt('face', '0'))]);
        console.log(await game.shot(`${opt('prefix', 'p')}-${kind}-${poseName.replace(':', '.')}-${hour}`, 4));
      }
    }
  }
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

/** Whole runs by a scripted player: score, stones, missions, streak and rank as they stand in the save. */
async function progress() {
  const game = await open({ query: 'debug=1&mute=1&quality=low' });
  const outside = new Set();
  game.page.on('request', (r) => !/^(https?:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()) && outside.add(r.url()));
  await game.page.evaluate(() => (__shikhar.save.data.tutorialDone = true));
  const saved = () => game.page.evaluate(() => {
    __shikhar.save.flush();
    const key = Object.keys(localStorage).find((k) => localStorage[k].includes('"upgrades"'));
    const d = JSON.parse(localStorage[key]);
    const m = d.modules.meta;
    return { stones: d.stones, xp: m.xp, runs: m.runs, streak: m.streak.count, missions: m.days.at(-1)?.slots.map((x) => `${x.id} ${x.progress}`) ?? [], bests: m.bests };
  });
  console.log('before', JSON.stringify(await saved()));
  for (const style of opt('styles', 'new,careless,god').split(',')) {
    await game.page.evaluate((god) => (__shikhar.debug.god = god), style === 'god');
    await game.start(opt('route', 'route1'), Number(opt('seed', '100')));
    await game.play({ ...(STYLES[style] ?? STYLES.careful), seed: 5, frames: 40_000 });
    await game.until(`__shikhar.flow.runOverPhase !== 'none'`, 8000);
    await game.page.evaluate(() => __shikhar.flow.runOverPhase === 'reviveOffer' && __shikhar.flow.declineRevive());
    await game.until(`__shikhar.flow.runOverPhase === 'results'`, 8000);
    const report = await game.page.evaluate(() => {
      const r = __shikhar.progress.report, own = __shikhar.flow.lastResult;
      return { outcome: own.outcome, metres: Math.round(own.distance), ownStones: own.stones, layerStones: r.stones.total, score: r.score, grade: r.grade, bestMultiplier: r.bestMultiplier, longestChain: r.longestChain, medals: r.medals.map((m) => m.id), missions: r.missions.map((m) => `${m.before}>${m.progress}/${m.target}`), chest: r.chest?.tier, rankUps: r.rankUps.length, near: r.nearMisses.length };
    });
    console.log(style, JSON.stringify(report));
    console.log('  save', JSON.stringify(await saved()));
  }
  console.log('requests to other machines:', outside.size ? [...outside] : 'none');
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

const commands = { progress, walk, runs, soak, budget, portraits, campaign, pieces, boss, hazards, again, cost, stutter };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = commands[args[0]];
  if (!command) console.log('usage: playtest.mjs progress | walk | runs | soak | budget | portraits | campaign | pieces | boss | hazards | again | cost | stutter');
  else await command();
  process.exit(0);
}
