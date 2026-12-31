// The route gallery under real touch gestures: node tests/ui/slider.mjs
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
  if (process.env.TRACE) page.on('console', (m) => console.log('   ', m.text().slice(0, 160)));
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
  const slots = [...row.querySelectorAll('.sk-slot')];
  const box = row.getBoundingClientRect();
  const open = slots.findIndex((s) => s.classList.contains('is-open'));
  const card = slots[open].firstElementChild.getBoundingClientRect();
  // The two sides of the window a card shows itself through.
  const window_ = (s) => { const v = getComputedStyle(s.firstElementChild).clipPath.match(/inset\(([^r)]*)/)[1].trim().split(/\s+/).map(parseFloat); return { r: v[1] ?? v[0], l: v[3] ?? v[1] ?? v[0] }; };
  const hidden = (s) => window_(s).l + window_(s).r;
  return {
    open, opened: slots.filter((s) => s.classList.contains('is-open')).length, clip: hidden(slots[open]),
    off: Math.abs(card.left + card.width / 2 - box.left - box.width / 2), ratio: card.width / card.height,
    whole: card.left >= -1 && card.right <= box.right + 1,
    strips: slots.filter((s, i) => i !== open).map((s) => Math.round(s.firstElementChild.getBoundingClientRect().width - hidden(s))),
    pressed: slots.findIndex((s) => s.firstElementChild.getAttribute('aria-pressed') === 'true'),
    dot: [...document.querySelectorAll('.is-expedition .sk-dots i')].findIndex((d) => d.classList.contains('on')),
    title: document.querySelector('.sk-brief h2').textContent, count: slots.length,
  };
});
const preview = (page) => page.evaluate(() => { const p = document.querySelector('.sk-preview'); return p ? { title: p.querySelector('h2').textContent, art: p.querySelector('.sk-preview-art img').naturalWidth } : null; });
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
  check('opens centred on the chosen route', s.open === 1 && s.pressed === 1 && s.off < 1.5, JSON.stringify(s));
  check('one card is open to its whole picture, the rest are strips', s.opened === 1 && s.clip === 0 && Math.abs(s.ratio - 1.5) < 0.02 && s.whole && s.strips.every((w) => w < 90), JSON.stringify([s.ratio, s.strips]));
  await page.screenshot({ path: 'shots/ui-slider-rest.png' });

  // A slow drag of about one card.
  await drag(330, 258, { steps: 14, gap: 24, hold: 120 });
  await rest();
  s = await look(page);
  check('a drag moves one card and snaps to it', s.open === 2 && s.off < 1.5, JSON.stringify([s.open, s.off]));
  check('the card it rests on is chosen', s.pressed === 2 && s.dot === 2 && s.title === 'The Ruined Stair', s.title);
  check('scroll events reach a capture listener on window', (await page.evaluate(() => window.__scrolls)) > 3);

  // A quick flick carries further than the finger.
  await shifts(page);
  await drag(400, 250, { steps: 4, gap: 8 });
  await rest();
  s = await look(page);
  check('a flick carries on and snaps', s.open >= 3 && s.pressed === s.open && s.off < 1.5 && s.pressed === s.open, JSON.stringify([s.open, s.pressed]));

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
  check('still on the last card', s.open === s.count - 1 && s.pressed === s.open && s.off < 1.5);

  // A fling into the start bounces by itself.
  await page.evaluate(() => document.querySelector('.is-expedition .sk-slides').scrollTo({ left: 0, behavior: 'instant' }));
  await rest();
  await shifts(page);
  const pulled = await drag(150, 400, { steps: 14, gap: 24, hold: 250, peek: () => shifts(page) });
  check('the other end stretches too', pulled.last > 25 && pulled.max < 90, JSON.stringify(pulled));
  await rest();
  s = await look(page);
  check('first card, at rest', s.open === 0 && s.pressed === 0 && (await shifts(page)).last === 0);

  // Taps.
  await page.locator('[data-action="route-next"]').tap({ force: true });
  await rest();
  s = await look(page);
  check('the arrow goes one card on', s.open === 1 && s.pressed === 1);
  await page.locator('[data-action="route-prev"]').tap({ force: true });
  await rest();
  check('the arrow at the end is off', await page.evaluate(() => getComputedStyle(document.querySelector('[data-action="route-prev"]')).pointerEvents === 'none'));
  const strip = (n) => page.evaluate((i) => {
    const slot = document.querySelectorAll('.is-expedition .sk-slot')[i];
    const r = slot.firstElementChild.getBoundingClientRect();
    const w = parseFloat(slot.parentElement.style.getPropertyValue('--strip'));
    const x = slot.classList.contains('is-open') ? r.left + r.width / 2 : slot.classList.contains('is-after') ? r.right - w / 2 : r.left + w / 2;
    return { x, y: r.top + r.height * 0.7 };
  }, n);
  let at = await strip(1);
  if (process.env.TRACE) console.log(at, await page.evaluate(({ x, y }) => { for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchend', 'click']) window.addEventListener(t, (e) => console.log(t, e.target.className, e.defaultPrevented), true); return document.elementsFromPoint(x, y).slice(0, 4).map((e) => e.className); }, at));
  await page.touchscreen.tap(at.x, at.y);
  await page.waitForTimeout(60);
  const chosen = await look(page);
  await rest();
  s = await look(page);
  check('tapping a strip opens and chooses it at once, then centres it', chosen.pressed === 1 && chosen.open === 1 && s.open === 1 && s.off < 1.5 && !(await preview(page)), JSON.stringify([chosen.pressed, s.open, s.off]));
  at = await strip(2);
  await page.touchscreen.tap(at.x, at.y);
  await rest();
  s = await look(page);
  const veil = await page.evaluate(() => { const c = document.querySelector('.sk-slot.is-open .sk-card'); return { locked: c.classList.contains('is-locked'), badge: !!c.querySelector('.sk-card-top .sk-tag'), why: c.querySelector('.sk-card-text small').textContent, dark: getComputedStyle(c.querySelector('.sk-card-open')).backgroundColor.match(/rgba\(16, 26, 36, ([\d.]+)\)/)?.[1] }; });
  check('a locked card opens too, under a light tint, and says why', s.open === 2 && veil.locked && veil.badge && veil.why.length > 10 && Number(veil.dark) <= 0.25, JSON.stringify(veil));
  // A swipe that starts and ends on the open card is not a tap on it.
  await drag(300, 268, { steps: 8, gap: 20, hold: 60 });
  await rest();
  check('a swipe never opens the picture', !(await preview(page)));
  s = await look(page);
  at = await strip(s.open);
  await page.touchscreen.tap(at.x, at.y);
  await page.waitForTimeout(700);
  let whole = await preview(page);
  check('a tap on the open card shows the whole picture, large', whole?.title === s.title && whole.art === 1536, JSON.stringify(whole));
  await page.touchscreen.tap(4, 385);
  await page.waitForTimeout(300);
  check('a tap beside it closes it', !(await preview(page)));
  await page.locator('.sk-slot.is-open .sk-enlarge').tap({ force: true });
  await page.waitForTimeout(300);
  check('so does its own button open it', !!(await preview(page)));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('shikhar:back', { cancelable: true })));
  await page.waitForTimeout(300);
  check('and Back closes it, staying at camp', !(await preview(page)) && (await page.evaluate(() => window.__shikhar.flow.state)) === 'camp');
  const kept = (await look(page)).open;
  await page.locator('[data-action="tab-gear"]').tap({ force: true });
  await page.waitForTimeout(300);
  await page.locator('[data-action="tab-expedition"]').tap({ force: true });
  await page.waitForTimeout(500);
  s = await look(page);
  check('coming back finds the row where it was', s.open === kept && s.off < 1.5, JSON.stringify([s.open, s.off]));

  // Frames while a swipe runs with the processor slowed down four times.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => { window.__gaps = []; let last = 0; const f = (t) => { if (last) window.__gaps.push(t - last); last = t; window.__gaps.length < 90 && requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await drag(400, 250, { steps: 6, gap: 12 });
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
  check('right arrow key', s.open === 2 && s.pressed === 2, JSON.stringify([s.open, s.pressed]));
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(1200);
  s = await look(page);
  check('left arrow key', s.open === 1 && s.pressed === 1);
  await page.mouse.move(300, 200);
  await page.mouse.down();
  await page.mouse.move(260, 200, { steps: 8 });
  await page.mouse.move(216, 200, { steps: 8 });
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(1300);
  s = await look(page);
  check('a mouse drags the row, and letting go is not a click', s.open === 2 && s.pressed === 2 && s.off < 1.5 && !(await preview(page)), JSON.stringify([s.open, s.pressed, s.off]));
  check('snapping is back on', await page.evaluate(() => !document.querySelector('.is-expedition .sk-slides').classList.contains('is-dragging')));

  // The owner's desktop: everything fits, nothing scrolls, hovering opens.
  await page.mouse.move(5, 5);
  await page.setViewportSize({ width: 1915, height: 937 });
  await page.waitForTimeout(1200);
  s = await look(page);
  await page.screenshot({ path: 'shots/ui-gallery-desktop.png' });
  check('on a desktop the row fits', s.whole && Math.abs(s.ratio - 1.5) < 0.02 && (await page.evaluate(() => { const r = document.querySelector('.is-expedition .sk-slides'); return r.scrollWidth <= r.clientWidth + 1; })), JSON.stringify(s));
  const mid = (n) => page.evaluate((i) => { const slot = document.querySelectorAll('.is-expedition .sk-slot')[i]; const r = slot.firstElementChild.getBoundingClientRect(); return [slot.classList.contains('is-after') ? r.right - 30 : slot.classList.contains('is-open') ? r.left + r.width / 2 : r.left + 30, r.top + r.height / 2]; }, n);
  await page.mouse.move(...(await mid(4)));
  await page.waitForTimeout(40);
  check('a passing pointer opens nothing yet', (await look(page)).open === 2);
  await page.waitForTimeout(600);
  s = await look(page);
  check('hovering opens a card without choosing it', s.open === 4 && s.pressed === 2, JSON.stringify([s.open, s.pressed]));
  await page.waitForTimeout(500);
  check('and it stays open under a still pointer', (await look(page)).open === 4);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(600);
  check('leaving goes back to the chosen one', (await look(page)).open === 2);
  await page.mouse.move(...(await mid(4)));
  await page.waitForTimeout(600);
  await page.mouse.click(...(await mid(4)));
  await page.waitForTimeout(600);
  s = await look(page);
  check('a click chooses it', s.open === 4 && s.pressed === 4 && !(await preview(page)));
  await page.mouse.click(...(await mid(4)));
  await page.waitForTimeout(500);
  check('a second click shows the picture', !!(await preview(page)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Esc closes it', !(await preview(page)) && (await page.evaluate(() => window.__shikhar.flow.state)) === 'camp');
  await page.mouse.move(5, 5);
  await page.evaluate(() => document.querySelector('[data-action="camp-back"]').focus());
  await page.waitForTimeout(500);
  for (let i = 0; i < 8 && (await page.evaluate(() => document.activeElement.dataset.action)) !== 'route-route1'; i++) await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
  s = await look(page);
  check('keyboard focus opens a card', s.open === 1 && s.pressed === 4, JSON.stringify([s.open, s.pressed]));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { const c = window.__shikhar; c.save.data.settings.reduceMotion = true; c.events.emit('settings:changed', {}); });
  check('reduced motion: it switches without moving', await page.evaluate(() => getComputedStyle(document.querySelector('.sk-card')).transitionDuration === '0s'));
  await context.close();
}
await browser.close();
await server.close();
console.log(failed ? `${failed} FAILED` : 'all checks passed');
process.exit(failed ? 1 : 0);
