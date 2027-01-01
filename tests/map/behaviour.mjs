#!/usr/bin/env node
/**
 * Opens the game in headless Chromium, mounts the map and uses it as a player would; then
 * measures `map.update` with the CPU slowed down 4x. One browser; prints a line per check.
 *   node tests/map/behaviour.mjs
 */
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const server = await createServer({ server: { port: 5900 + Math.floor(Math.random() * 90), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (name, ok, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${more}`);
};

try {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(`${url}?autostart=route1&seed=7&mute=1&god=1&quality=low`);
  await page.waitForFunction(() => window.__shikhar?.flow.state === 'run', null, { timeout: 120_000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => import('/src/map/debug.ts').then((m) => m.mountDebug({ mates: 3, z: 40 })));
  await page.evaluate(() => {
    window.__shown = [];
    window.__shikhar.events.on('thrill:cinematic', (e) => window.__shown.push(e.kind));
  });
  const cdp = await context.newCDPSession(page);

  const differs = await page.evaluate(async () => {
    const [{ previewSource }, { readRoute }] = await Promise.all([import('/src/map/source.ts'), import('/src/map/route.ts')]);
    const { world, gameplay } = window.__shikhar;
    const { plan } = gameplay.run;
    const found = {};
    for (const step of previewSource(plan, found)) void step;
    const marks = (features, centre) => {
      const r = readRoute(plan, features, centre);
      return [...r.landmarks, ...r.checkpoints].map((m) => `${m.kind ?? 'checkpoint'} ${Math.round(m.x)} ${Math.round(m.z)}`).sort();
    };
    const a = marks(found.features, found.source.centreX);
    const b = marks(world.features, (z) => world.pathCenterX(z));
    const out = [...a.filter((m) => !b.includes(m)).map((m) => `only preview: ${m}`), ...b.filter((m) => !a.includes(m)).map((m) => `only run: ${m}`)];
    for (let z = 0; z < plan.length; z += 50) {
      const d = Math.abs(found.source.centreX(z) - world.pathCenterX(z));
      if (d > 0.1) out.push(`path off by ${d.toFixed(1)} at ${z}`);
    }
    return out;
  });
  check('the preview shows the same mountain as the run', differs.length === 0, differs.slice(0, 12).join(' | '));
  const isOpen = () => page.evaluate(() => window.__map.isOpen);
  const state = () => page.evaluate(() => window.__shikhar.flow.state);
  // Times are given, because this machine draws so slowly that a tap would count as a long press.
  let clock = Date.now() / 1000;
  const touch = (type, points, after = 0.05) => cdp.send('Input.dispatchTouchEvent', { type, timestamp: (clock += after), touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  const tap = async (x, y) => {
    await touch('touchStart', [[9, x, y]]);
    await touch('touchEnd', []);
    clock = Math.max(clock, Date.now() / 1000);
    await page.waitForTimeout(350);
  };
  const centre = async (selector) => {
    const b = await page.locator(selector).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };

  const [sx, sy] = await centre('.sk-map-small');
  await tap(sx, sy);
  check('a tap on the small map opens the large one', await isOpen());
  const [cx, cy] = await centre('.sk-map-close');
  await tap(cx, cy);
  check('the X closes it', !(await isOpen()));

  await touch('touchStart', [[1, 150, 300]]);
  await touch('touchMove', [[1, 150, 250]]);
  // The test protocol cannot lift one finger of two, so the second one is made by hand.
  await page.evaluate(([x, y]) => {
    const button = document.querySelector('.sk-map-small');
    for (const type of ['pointerdown', 'pointerup']) button.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'touch', isPrimary: false, button: 0, clientX: x, clientY: y, bubbles: true }));
  }, [sx, sy]);
  await page.waitForTimeout(200);
  check('opens with a second finger while the joystick is held', await isOpen());
  check('the hero keeps walking', await page.evaluate(() => window.__shikhar.input.moveY > 0.5));
  await touch('touchEnd', []);
  await page.waitForTimeout(200);
  check('letting the joystick go does not close it', await isOpen());

  await touch('touchStart', [[1, 150, 320]]);
  await touch('touchMove', [[1, 190, 280]]);
  await page.waitForTimeout(150);
  await touch('touchEnd', []);
  check('a drag below the map does not close it', await isOpen());

  const zoom = () => page.evaluate(() => document.querySelector('.sk-map-strip').getBoundingClientRect().height);
  check('the map leaves room for the controls', (await zoom()) < 200, `${await zoom()} px`);
  const look = await page.evaluate(() => [window.__shikhar.input.lookDX, window.__shikhar.input.moveX]);
  await touch('touchStart', [[1, 300, 120], [2, 400, 120]]);
  await touch('touchMove', [[1, 200, 120], [2, 520, 120]]);
  await touch('touchEnd', []);
  const after = await page.evaluate(() => [window.__shikhar.input.lookDX, window.__shikhar.input.moveX]);
  check('a pinch on the map neither turns the view nor walks', JSON.stringify(look) === JSON.stringify(after) && (await isOpen()));
  await page.screenshot({ path: 'shots/behaviour-pinch.png' });

  await tap(300, 330);
  check('a tap beside the map closes it', !(await isOpen()));

  await page.keyboard.press('m');
  check('M opens it', await isOpen());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Esc closes it and does not pause', !(await isOpen()) && (await state()) === 'run');

  await page.evaluate(() => window.__map.open());
  const opened = await isOpen();
  const handled = await page.evaluate(() => {
    const e = new CustomEvent('shikhar:back', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  await page.waitForTimeout(300);
  check('Back on Android closes it and does not pause', handled && !(await isOpen()) && (await state()) === 'run', JSON.stringify([opened, handled, await isOpen(), await state()]));

  await page.evaluate(() => {
    window.__map.open();
    window.__shikhar.events.emit('player:damaged', { amount: 5, source: 'wolf', healthAfter: 90 });
  });
  check('a blow closes it', !(await isOpen()));
  await page.evaluate(() => {
    window.__map.open();
    window.__shikhar.flow.pause();
  });
  // The map follows the game's state at its next update; how soon that comes depends on this machine.
  const showing = (want) => page.waitForFunction((on) => document.querySelector('.sk-map').classList.contains('is-on') === on, want, { timeout: 15_000 }).then(() => true, () => false);
  check('pausing closes and hides it', (await showing(false)) && !(await isOpen()));
  await page.evaluate(() => window.__shikhar.flow.resume());
  check('it is back after the pause', await showing(true));

  console.log('     directed moments during the test:', await page.evaluate(() => window.__shown));

  // ---- cost
  await page.evaluate(() => {
    clearInterval(window.__mapLoop);
    const g = window.__shikhar;
    for (const [dx, dz] of [[14, 20], [-12, -50]]) {
      const at = g.player.position.clone();
      at.x += dx;
      at.z += dz;
      const c = g.creatures.spawn('wolf', at);
      c.alerted = c.hold = true;
    }
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const measure = (frames) => page.evaluate(async (n) => {
    const times = [];
    for (let i = 0; i < n; i++) {
      await new Promise(requestAnimationFrame);
      // As at 60 frames a second, whatever this machine manages to draw.
      const start = performance.now();
      for (let k = 0; k < 6; k++) window.__map.update(1 / 60);
      times.push((performance.now() - start) / 6);
    }
    const mean = times.reduce((a, b) => a + b, 0) / n;
    times.sort((a, b) => a - b);
    const at = (q) => Number((times[Math.floor((n - 1) * q)] * 6).toFixed(2));
    return { mean: Number(mean.toFixed(3)), perDrawing: { half: at(0.5), p95: at(0.95), worst: at(1) } };
  }, frames);
  const small = await measure(60);
  check('small map: average per frame, CPU 4x slower', small.mean <= 0.15, JSON.stringify(small));
  await page.evaluate(() => window.__map.open());
  console.log('     large map open, for comparison:', JSON.stringify(await measure(25)));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  check('no errors on the page', problems.length === 0, problems.slice(0, 5).join(' | '));
  await context.close();
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
