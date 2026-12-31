#!/usr/bin/env node
/**
 * Measures the game's own main-thread cost per frame, per module, with the CPU slowed
 * down to stand in for a phone. The graphics chip is NOT measured here (this machine
 * draws in software): read the script times, not the frame rate.
 *
 *   node scripts/perf.mjs                         camp, a walk and a fight, low tier, CPU 4x slower
 *   node scripts/perf.mjs --scenes walk --quality medium --throttle 6 --profile
 *
 * Options:
 *   --scenes    comma list of camp, walk, fight, boss (default camp,walk,fight)
 *   --quality   low | medium | high (default low)
 *   --throttle  CPU slow-down factor (default 4)
 *   --seconds   seconds measured per scene (default 12)
 *   --profile   also print the functions with the most self time, grouped by source folder
 *   --dist      serve the built dist/ folder instead of the dev server
 */
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
};
const scenes = String(opt('scenes', 'camp,walk,fight')).split(',');
const quality = opt('quality', 'low');
const throttle = Number(opt('throttle', 4));
const seconds = Number(opt('seconds', 12));
const profile = opt('profile', false) === true;

const QUERIES = {
  camp: 'scene=camp',
  walk: 'autostart=route1&seed=7&god=1',
  fight: 'autostart=route1&seed=7&god=1&creaturetest=wolf,wolf,bear&creatureattack=1',
  boss: 'autostart=route1&seed=7&god=1&creaturetest=yeti&creatureattack=1',
};

const port = 6100 + Math.floor(Math.random() * 500);
const server = opt('dist', false)
  ? await preview({ preview: { port, host: '127.0.0.1' }, logLevel: 'error' })
  : await createServer({ server: { port, host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
if (server.listen) await server.listen();
const address = server.httpServer.address();
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const round = (n) => Math.round(n * 100) / 100;
const results = {};

for (const scene of scenes) {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/?debug=1&mute=0&quality=${quality}&${QUERIES[scene] ?? QUERIES.camp}`);
  await page.waitForFunction(() => window.__shikhar && ['camp', 'run'].includes(window.__shikhar.flow.state), null, { timeout: 180_000 });
  await page.waitForTimeout(4000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  if (scene !== 'camp') {
    // Walk forward and keep looking around, as a player does.
    await page.keyboard.down('w');
    await page.evaluate(() => {
      const g = window.__shikhar;
      let t = 0;
      window.__look = setInterval(() => {
        t += 0.1;
        g.input.lookDX += Math.sin(t) * 6;
      }, 33);
    });
  }
  if (profile) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  const samples = [];
  for (let i = 0; i < seconds; i++) {
    await page.waitForTimeout(1000);
    samples.push(await page.evaluate(() => JSON.parse(JSON.stringify(window.__shikhar.perf.sample))));
  }
  let top = null;
  if (profile) {
    const { profile: data } = await cdp.send('Profiler.stop');
    const self = new Map();
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const dt = data.timeDeltas;
    data.samples.forEach((id, i) => {
      const node = byId.get(id);
      const url = node.callFrame.url.replace(/^.*?\/(src|node_modules)\//, '$1/').replace(/\?.*$/, '');
      const key = `${url || '(native)'} :: ${node.callFrame.functionName || '(anonymous)'}`;
      self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
    });
    const total = [...self.values()].reduce((a, b) => a + b, 0);
    const folders = new Map();
    for (const [key, ms] of self) {
      const m = key.match(/^(src\/[a-z]+|node_modules\/[^/]+)/);
      const folder = m ? m[1] : key.startsWith('(native)') ? key.split(' :: ')[1] : 'other';
      folders.set(folder, (folders.get(folder) ?? 0) + ms);
    }
    top = {
      folders: [...folders].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k} ${round((v / total) * 100)}%`),
      functions: [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${round((v / total) * 100)}%  ${k}`),
    };
  }
  await page.evaluate(() => clearInterval(window.__look));
  const stats = await page.evaluate(() => window.__shikhar.render.getStats());
  const usable = samples.filter((s) => s.frameMs > 0);
  const mean = (pick) => round(usable.reduce((a, s) => a + pick(s), 0) / Math.max(1, usable.length));
  const modules = {};
  for (const name of Object.keys(usable[0]?.modules ?? {})) modules[name] = mean((s) => s.modules[name] ?? 0);
  results[scene] = { scriptMs: mean((s) => s.scriptMs), modules, softwareFrameMs: mean((s) => s.frameMs), stats, problems };
  console.log(`\n== ${scene} (${quality}, CPU ${throttle}x slower)`);
  console.log(`script per frame: ${results[scene].scriptMs} ms`, JSON.stringify(modules));
  console.log(`draw calls ${stats.drawCalls}, triangles ${stats.triangles}, textures ${stats.textures}`);
  if (top) {
    console.log('by folder:', top.folders.join(' | '));
    console.log(top.functions.join('\n'));
  }
  if (problems.length) console.log('PROBLEMS', problems);
  await context.close();
}

await browser.close();
if (server.close) await server.close();
else server.httpServer.close();
process.exit(0);
