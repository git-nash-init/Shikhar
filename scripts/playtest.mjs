#!/usr/bin/env node
/**
 * Plays the game automatically in headless Chromium, stepping it at a fixed
 * 30 Hz as fast as the machine allows (nothing is drawn except for pictures).
 *
 *   node scripts/playtest.mjs walk --routes route1,route3 --seeds 7,21   every trail, nothing hurts
 *   node scripts/playtest.mjs runs --route route1 --style new --count 6  damage, stones and pace
 *   node scripts/playtest.mjs soak                                        five runs in a row, leak check
 *   node scripts/playtest.mjs budget                                      frame cost in a fight on each tier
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
  new: { avoid: 0.6, fight: true, dodge: 0.4, tools: true, herbs: 5, sprint: false },
  careful: { avoid: 0.95, fight: true, dodge: 0.85, tools: true, herbs: 12, sprint: false },
  careless: { avoid: 0.2, fight: false, dodge: 0, tools: false, herbs: 0, sprint: true },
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
    const perStage = {};
    for (const e of log.filter((x) => x.type === 'damage')) {
      const s = Math.floor(e.z / 400);
      (perStage[s] ??= {})[e.source] = Math.round((perStage[s][e.source] ?? 0) + e.amount);
    }
    const stageTimes = log.filter((x) => x.type === 'stage').map((x) => Math.round(x.t - log.find((y) => y.type === 'stage').t));
    rows.push(result);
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
        __bot.draw = false;
        return worst;
      }, [kinds, z]);
      await game.shot(`budget-${tier}-${route}`, 1);
      console.log(tier, route, z, JSON.stringify(s));
    }
    await game.close();
  }
}

/** Close-ups of single creatures, side on and three-quarter, by day and by night. */
async function portraits() {
  const quality = opt('quality', 'high');
  const game = await open({ query: `debug=1&mute=1&god=1&creaturetest=1&quality=${quality}`, size: [640, 420] });
  await game.start(opt('route', 'route1'), 7);
  await game.hud(false);
  await game.page.evaluate((z) => {
    __bot.teleport(z);
    __bot.frames(10);
  }, Number(opt('z', '40')));
  for (const hour of opt('hours', '13').split(',').map(Number)) {
    for (const kind of opt('kinds', 'yeti,bear,wolf,crawler,leopard,wraith,yak,guardian').split(',')) {
      for (const poseName of opt('poses', 'idle').split(',')) {
        await game.page.evaluate(([k, p, h, turn, zoom]) => {
          const { render, player, world, creatures } = __shikhar;
          const env = { timeOfDay: h, weather: { ...world.weather, kind: h > 24 ? 'blizzard' : world.weather.kind, intensity: h > 24 ? 0.9 : world.weather.intensity }, biome: world.biomeAt(player.position.x, player.position.z) };
          env.timeOfDay = h % 24;
          __bot.setEnv ??= render.setEnvironment.bind(render);
          render.setEnvironment = () => {};
          __creatures.lineup(p);
          const c = creatures.list().find((x) => x.kind === k);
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
          __bot.camera = () => {
            render.camera.position.copy(eye);
            render.camera.lookAt(look);
            render.camera.updateMatrixWorld();
          };
          __bot.setEnv(env);
          __bot.frames(14);
        }, [kind, poseName, hour, Number(opt('turn', '0.75')), Number(opt('zoom', '1'))]);
        console.log(await game.shot(`${opt('prefix', 'p')}-${kind}-${poseName}-${hour}`, 4));
      }
    }
  }
  if (game.problems.length) console.log('PROBLEMS', [...new Set(game.problems)].slice(0, 12));
  await game.close();
}

const commands = { walk, runs, soak, budget, portraits };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = commands[args[0]];
  if (!command) console.log('usage: playtest.mjs walk | runs | soak | budget | portraits');
  else await command();
  process.exit(0);
}
