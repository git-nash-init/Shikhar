// The route row under real touch gestures: node tests/ui/slider.mjs
// Swipe, fling, the elastic pull past both ends, arrows, keys, mouse drag, and that scroll
// events still reach a capture listener on window (the portfolio's scroll reporter needs them).
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const url = `http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7&scene=camp`;
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${extra}`); };

const open = async (touch) => {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  await page.goto(url);
  await page.waitForFunction(() => window.__shikhar?.flow?.state === 'camp');
  // The picture is drawn in software here; without it the page runs at the speed it has on a phone.
  await page.evaluate(() => {
    const c = window.__shikhar;
    c.render.render = () => {};
    window.__scrolls = 0;
    window.addEventListener('scroll', () => window.__scrolls++, { capture: true, passive: true });
    window.__shift = [];
    const row = () => document.querySelector('.is-expedition .sk-slides');
    const watch = () => {
      const m = row()?.style.transform.match(/translate3d\((-?[\d.]+)px/);
      window.__shift.push(m ? Number(m[1]) : 0);
      requestAnimationFrame(watch);
    };
    watch();
  });
  await page.waitForTimeout(1200);
  return { context, page, cdp: await context.newCDPSession(page) };
};
const look = (page) => page.evaluate(() => {
  const row = document.querySelector('.is-expedition .sk-slides');
  const cards = [...row.children];
  const mid = row.getBoundingClientRect().left + row.clientWidth / 2;
  const offs = cards.map((c) => { const r = c.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid); });
  const near = offs.indexOf(Math.min(...offs));
  return {
    left: row.scrollLeft, max: row.scrollWidth - row.clientWidth, near, off: offs[near],
    pressed: cards.findIndex((c) => c.getAttribute('aria-pressed') === 'true'),
    dot: [...document.querySelectorAll('.is-expedition .sk-dots i')].findIndex((d) => d.classList.contains('on')),
    title: document.querySelector('.sk-brief h2').textContent, count: cards.length,
    width: cards.map((c) => c.getBoundingClientRect().width),
  };
});
const shifts = (page) => page.evaluate(() => { const s = window.__shift; window.__shift = []; return { min: Math.min(...s), max: Math.max(...s), last: s[s.length - 1] }; });

{
  const { context, page, cdp } = await open(true);
  const drag = async (from, to, { steps = 8, gap = 16, hold = 0, y = 200, peek } = {}) => {
    const point = (x) => [{ id: 1, x, y }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(from + ((to - from) * i) / steps) });
      await page.waitForTimeout(gap);
    }
    if (hold) await page.waitForTimeout(hold);
    const seen = peek ? await peek() : null;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return seen;
  };
  const rest = () => page.waitForTimeout(1300);

  let s = await look(page);
  check('opens centred on the chosen route', s.near === 1 && s.pressed === 1 && s.off < 1.5, JSON.stringify(s));
  check('the card in focus is the largest', s.width[1] > s.width[0] * 1.05 && s.width[1] > s.width[2] * 1.05, s.width.map(Math.round).join());
  await page.screenshot({ path: 'shots/ui-slider-rest.png' });

  // A slow drag of about one card.
  await drag(330, 180, { steps: 14, gap: 24, hold: 120 });
  await rest();
  s = await look(page);
  check('a drag moves one card and snaps to it', s.near === 2 && s.off < 1.5, JSON.stringify([s.near, s.off]));
  check('the card it rests on is chosen', s.pressed === 2 && s.dot === 2 && s.title === 'The Ruined Stair', s.title);
  check('scroll events reach a capture listener on window', (await page.evaluate(() => window.__scrolls)) > 3);

  // A quick flick carries further than the finger.
  await shifts(page);
  await drag(400, 250, { steps: 4, gap: 8 });
  await rest();
  s = await look(page);
  check('a flick carries on and snaps', s.near >= 3 && s.off < 1.5 && s.pressed === s.near, JSON.stringify([s.near, s.pressed]));

  // To the far end, then pull past it.
  await page.evaluate(() => document.querySelector('.is-expedition .sk-slides').scrollTo({ left: 9999, behavior: 'instant' }));
  await rest();
  await shifts(page);
  const held = await drag(400, 150, { steps: 14, gap: 24, hold: 250, peek: async () => { await page.screenshot({ path: 'shots/ui-slider-pull.png' }); return shifts(page); } });
  check('pulling past the end stretches', held.last < -25 && held.min > -90, JSON.stringify(held));
  await rest();
  const after = await shifts(page);
  s = await look(page);
  check('and springs back with a soft bounce', after.last === 0 && after.max > 0.5 && after.max < 20, JSON.stringify(after));
  check('still on the last card', s.near === s.count - 1 && s.pressed === s.near && s.off < 1.5);

  // A fling into the start bounces by itself.
  await page.evaluate(() => document.querySelector('.is-expedition .sk-slides').scrollTo({ left: 0, behavior: 'instant' }));
  await rest();
  await shifts(page);
  const pulled = await drag(150, 400, { steps: 14, gap: 24, hold: 250, peek: () => shifts(page) });
  check('the other end stretches too', pulled.last > 25 && pulled.max < 90, JSON.stringify(pulled));
  await rest();
  s = await look(page);
  check('first card, at rest', s.near === 0 && s.pressed === 0 && (await shifts(page)).last === 0);

  // Taps.
  await page.locator('[data-action="route-next"]').tap({ force: true });
  await rest();
  s = await look(page);
  check('the arrow goes one card on', s.near === 1 && s.pressed === 1);
  await page.locator('[data-action="route-prev"]').tap({ force: true });
  await rest();
  check('the arrow at the end is gone', await page.evaluate(() => getComputedStyle(document.querySelector('[data-action="route-prev"]')).visibility === 'hidden'));
  await page.touchscreen.tap(385, 130);
  const chosen = await look(page);
  await rest();
  s = await look(page);
  check('tapping a neighbour chooses it at once and centres it', chosen.pressed === 1 && s.near === 1 && s.off < 1.5, JSON.stringify([chosen.pressed, s.near]));
  await page.locator('[data-action="tab-gear"]').tap({ force: true });
  await page.waitForTimeout(300);
  await page.locator('[data-action="tab-expedition"]').tap({ force: true });
  await page.waitForTimeout(500);
  s = await look(page);
  check('coming back finds the row where it was', s.near === 1 && s.off < 1.5, JSON.stringify([s.near, s.off]));

  // Frames while a swipe runs with the processor slowed down four times.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => { window.__gaps = []; let last = 0; const f = (t) => { if (last) window.__gaps.push(t - last); last = t; window.__gaps.length < 90 && requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await drag(400, 200, { steps: 6, gap: 12 });
  await page.waitForTimeout(2000);
  const gaps = (await page.evaluate(() => window.__gaps)).sort((a, b) => a - b);
  console.log(`     page frames during a swipe, 4x slower: median ${gaps[gaps.length >> 1].toFixed(1)} ms, 95% under ${gaps[Math.floor(gaps.length * 0.95)].toFixed(1)} ms, worst ${gaps[gaps.length - 1].toFixed(1)} ms`);
  await context.close();
}
{
  const { context, page } = await open(false);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1200);
  let s = await look(page);
  check('right arrow key', s.near === 2 && s.pressed === 2, JSON.stringify([s.near, s.pressed]));
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(1200);
  s = await look(page);
  check('left arrow key', s.near === 1 && s.pressed === 1);
  await page.mouse.move(280, 200);
  await page.mouse.down();
  await page.mouse.move(180, 200, { steps: 8 });
  await page.mouse.move(100, 200, { steps: 8 });
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(1300);
  s = await look(page);
  check('a mouse drags the row, and letting go is not a click', s.near === 2 && s.pressed === 2 && s.off < 1.5, JSON.stringify([s.near, s.pressed, s.off]));
  check('snapping is back on', await page.evaluate(() => !document.querySelector('.is-expedition .sk-slides').classList.contains('is-dragging')));
  await context.close();
}
await browser.close();
await server.close();
console.log(failed ? `${failed} FAILED` : 'all checks passed');
process.exit(failed ? 1 : 0);
