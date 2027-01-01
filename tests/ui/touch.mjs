// Real multi-touch, back button and tutorial checks: node tests/ui/touch.mjs
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');

const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7&god=1`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const page = await context.newPage();
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(e.message));
await page.goto(url);
await page.waitForFunction(() => window.__shikhar?.flow?.state === 'menu', null, { timeout: 180000 });
const cdp = await context.newCDPSession(page);
const wait = (ms) => page.waitForTimeout(ms);
const run = (js) => page.evaluate(js);
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${extra}`);
};
const points = new Map();
const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...points].map(([id, p]) => ({ id, x: p.x, y: p.y })) });
const down = async (id, x, y) => { points.set(id, { x, y }); await send('touchStart'); };
const move = async (id, x, y) => { points.set(id, { x, y }); await send('touchMove'); };
// Lifting one finger is a touchEnd that names only that finger.
const up = async (id) => {
  const p = points.get(id);
  points.delete(id);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x: p.x, y: p.y }] });
};
const centre = async (action) => {
  const box = await page.locator(`[data-action="${action}"]`).last().boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const tap = async (action) => { await page.locator(`[data-action="${action}"]`).last().tap(); await wait(400); };
const input = () => run(`(() => { const i = window.__shikhar.input; return { x: i.moveX, y: i.moveY, sprint: i.sprint }; })()`);
const state = () => run(`window.__shikhar.flow.state`);
const back = () => run(`(() => { const e = new CustomEvent('shikhar:back', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`);

await run(`(() => { const c = window.__shikhar; window.__log = { look: 0, press: [] };
  const look = c.input.addLook.bind(c.input); c.input.addLook = (x, y) => { window.__log.look += Math.abs(x) + Math.abs(y); look(x, y); };
  const press = c.input.press.bind(c.input); c.input.press = (a) => { window.__log.press.push(a); press(a); };
  c.save.data.tutorialDone = false; })()`);

check('back on title is left to the native layer', (await back()) === false);
await tap('begin');
await wait(300);
check('camp', (await state()) === 'camp');
check('back in camp goes to title', (await back()) === true);
await wait(500);
check('title again', (await state()) === 'menu');
await tap('begin');
await tap('set-out');
await page.waitForFunction(() => window.__shikhar.flow.state === 'run', null, { timeout: 180000 });
await wait(800);
const coach = () => run(`document.querySelector('.sk-tutorial.is-on .sk-coach small')?.textContent ?? null`);
// Steps count game time, which a software renderer plays more slowly than the clock on the wall.
const step = (n) =>
  page.waitForFunction((v) => parseInt(document.querySelector('.sk-tutorial.is-on .sk-coach small')?.textContent ?? '0', 10) >= v, n, { timeout: 12000 }).catch(() => {});
check('tutorial shows step 1', (await coach()) === '1 / 8', await coach());

// Joystick hold.
const z0 = await run(`window.__shikhar.player.position.z`);
await down(1, 160, 250);
await move(1, 160, 160);
await step(2);
let i = await input();
check('joystick forward', i.y > 0.95 && Math.abs(i.x) < 0.05, JSON.stringify(i));
const z1 = await run(`window.__shikhar.player.position.z`);
check('hero moved forward', z1 > z0 + 0.5, `${z0.toFixed(1)} -> ${z1.toFixed(1)}`);
check('tutorial advanced past move', (await coach()) === '2 / 8', await coach());

// Second finger looks while the first walks.
await down(2, 600, 140);
await move(2, 500, 150);
await move(2, 400, 160); // crosses into the left half: still a look drag
await wait(300);
i = await input();
const looked = await run(`window.__log.look`);
check('move + look together', i.y > 0.95 && looked > 190, `y=${i.y.toFixed(2)} look=${looked}`);
await up(2);
check('tutorial advanced past look', (await coach()) === '3 / 8', await coach());

// Sprint held with another finger.
const [sx, sy] = await centre('sprint');
await down(2, sx, sy);
await wait(300);
i = await input();
check('move + sprint together', i.sprint && i.y > 0.95);
await step(4);
await up(2);
await wait(200);
i = await input();
check('sprint releases, stick stays', !i.sprint && i.y > 0.95, JSON.stringify(i));
check('tutorial advanced past sprint', (await coach()) === '4 / 8', await coach());

// A finger that starts on a button never turns the camera.
const before = await run(`window.__log.look`);
const [ax, ay] = await centre('attack');
await down(3, ax, ay);
await move(3, ax - 180, ay - 90);
await wait(200);
i = await input();
const pressed = await run(`window.__log.press`);
check('move + attack together', pressed.includes('attack') && i.y > 0.95);
check('drag from a button does not look', (await run(`window.__log.look`)) === before);
await up(3);
await up(1);
i = await input();
check('release zeroes movement', i.x === 0 && i.y === 0);

// Walk lock: the thumb slides up onto the lock above the stick and lets go; the hero keeps walking.
await down(1, 160, 270);
await move(1, 160, 210);
await wait(120);
await move(1, 160, 150);
await wait(200);
check('the lock arms with the thumb on it', await run(`document.querySelector('.sk-stick').classList.contains('is-armed')`));
await up(1);
await wait(200);
i = await input();
check('letting go on the lock keeps walking ahead', i.x === 0 && i.y === 1 && (await run(`window.__shikhar.input.walkLock`)) === true, i);
check('the stick shows the lock held', await run(`document.querySelector('.sk-stick').classList.contains('is-locked')`));
await down(1, 170, 280);
await wait(120);
i = await input();
check('a thumb back on the stick takes over', i.y === 0 && (await run(`window.__shikhar.input.walkLock`)) === false, i);
await up(1);
await wait(120);
i = await input();
check('and letting go then stands still', i.x === 0 && i.y === 0, i);

// Finish the tutorial.
for (const action of ['jump', 'attack', 'dodge', 'tea']) {
  const [x, y] = await centre(action);
  await down(4, x, y);
  await up(4);
  await wait(500);
}
check('tutorial on meters card', (await coach()) === '8 / 8', await coach());
await page.screenshot({ path: 'shots/ui-tutorial-meters-844x390-en.png' });
await tap('tutorial-next');
check('tutorial done is saved', await run(`window.__shikhar.save.data.tutorialDone === true`));

// Back / Escape.
check('back pauses a run', (await back()) === true);
await wait(300);
check('paused', (await state()) === 'paused');
check('modalOpen while paused', await run(`window.__shikhar.ui.modalOpen`));
await tap('settings');
await back();
await wait(300);
check('back closes settings first', (await state()) === 'paused' && (await run(`!document.querySelector('.sk-modal')`)));
await tap('settings');
await page.keyboard.press('Escape');
await wait(400);
check('Escape closes settings, stays paused', (await state()) === 'paused' && (await run(`!document.querySelector('.sk-modal')`)), await state());
await back();
await wait(400);
check('back resumes', (await state()) === 'run');
await page.keyboard.press('Escape');
await wait(500);
check('Escape pauses once in a run', (await state()) === 'paused', await state());
await page.keyboard.press('Escape');
await wait(500);
check('Escape resumes once', (await state()) === 'run', await state());

// Left-handed, sprint toggle and live language switch from the settings panel.
await tap('pause');
await tap('settings');
await tap('lefthand-true');
await tap('sprintmode-true');
await tap('lang-hi');
check('language switched live', (await run(`document.querySelector('.sk-dialog h2').textContent`)) === 'सेटिंग्स');
await tap('close');
check('pause screen is Hindi too', (await run(`document.querySelector('.sk-pause h2').textContent`)) === 'विराम');
await tap('resume');
await wait(500);
const [mx] = await centre('attack');
check('buttons mirrored', mx < 422, String(mx));
await down(1, 650, 250);
await move(1, 650, 190);
await wait(200);
check('joystick on the right when left-handed', (await input()).y > 0.9);
await up(1);
let [tx, ty] = await centre('sprint');
await down(1, tx, ty);
await up(1);
check('sprint toggle stays on', (await input()).sprint === true);
await page.screenshot({ path: 'shots/ui-hud-lefty-844x390-hi.png' });
await down(1, tx, ty);
await up(1);
check('sprint toggle off', (await input()).sprint === false);

// Purchase outcomes.
await tap('pause');
await tap('settings');
await run(`(() => { const m = window.__shikhar.monetization; Object.defineProperty(m, 'available', { value: true, configurable: true });
  m.getRemoveAdsPrice = () => '₹500.00'; window.__outcome = 'cancelled'; m.purchaseRemoveAds = async () => window.__outcome; m.restorePurchases = async () => false; window.__shikhar.save.data.settings.language = 'en'; window.__shikhar.events.emit('settings:changed', {}); })()`);
const note = () => run(`document.querySelector('.sk-settings .sk-note')?.textContent ?? ''`);
for (const [outcome, start] of [['cancelled', 'Purchase cancelled'], ['pending', 'Your payment is pending'], ['unavailable', 'The store is not'], ['error', 'Something went wrong']]) {
  await run(`window.__outcome = '${outcome}'`);
  await tap('remove-ads-buy');
  check(`purchase ${outcome}`, (await note()).startsWith(start), await note());
}
await tap('restore-purchase');
check('restore with nothing', (await note()).startsWith('No earlier purchase'));
await run(`window.__shikhar.monetization.purchaseRemoveAds = async () => { window.__shikhar.save.data.adsRemoved = true; window.__shikhar.events.emit('ads:removed', {}); return 'purchased'; }`);
await tap('remove-ads-buy');
check('thank-you state', await run(`!!document.querySelector('.sk-thanks')`));
await page.screenshot({ path: 'shots/ui-thanks-844x390-en.png' });
await tap('close');
await tap('abandon');
await tap('abandon-confirm');
await page.waitForFunction(() => window.__shikhar.flow.state === 'camp', null, { timeout: 180000 });
check('abandon returns to camp', true);

// Reset progress keeps settings and the purchase.
await run(`window.__shikhar.save.data.stones = 999`);
await tap('settings');
await tap('reset-progress');
await tap('reset-continue');
await tap('reset-confirm');
const after = await run(`(() => { const d = window.__shikhar.save.data; return [d.stones, d.settings.leftHanded, d.adsRemoved]; })()`);
check('reset wipes progress, keeps settings and purchase', JSON.stringify(after) === '[0,true,true]', JSON.stringify(after));

// Tablet layout. (The first tap put the page in full screen, where the size is fixed.)
await run(`document.fullscreenElement ? document.exitFullscreen() : null`);
await wait(600);
await page.setViewportSize({ width: 1280, height: 800 });
await wait(800);
await page.screenshot({ path: 'shots/ui-camp-1280x800.png' });
await tap('set-out');
await page.waitForFunction(() => window.__shikhar.flow.state === 'run', null, { timeout: 180000 });
await wait(1200);
await page.screenshot({ path: 'shots/ui-hud-1280x800.png' });

// Largest phone: cannot-afford gear, a successful revive, and the countdown running out.
await page.setViewportSize({ width: 932, height: 430 });
await run(`(() => { const c = window.__shikhar; c.debug.god = false; c.save.data.tutorialDone = true; c.save.data.stones = 100;
  c.gameplay.meta.listUpgrades = () => [{ id: 'coat', nameKey: 'upgrade.coat.name', descKey: 'upgrade.coat.desc', level: 1, maxLevel: 3, cost: 270 }]; })()`);
await page.waitForFunction(() => window.__shikhar.flow.state === 'run');
await tap('pause');
await tap('abandon');
await tap('abandon-confirm');
await page.waitForFunction(() => window.__shikhar.flow.state === 'camp', null, { timeout: 180000 });
await tap('tab-gear');
check('cannot-afford state', await run(`!!document.querySelector('.sk-buy.is-poor') && document.querySelector('.sk-short').textContent.includes('170')`));
await page.screenshot({ path: 'shots/ui-gear-poor-932x430.png' });
await tap('tab-expedition');
const die = async () => {
  // A revived hero is briefly invulnerable, in (slow) game time.
  await page.waitForFunction(() => !window.__shikhar.player.invulnerable, null, { timeout: 180000 });
  await run(`window.__shikhar.gameplay.damagePlayer(9999, 'wolf')`);
  await page.waitForFunction(() => window.__shikhar.flow.runOverPhase === 'reviveOffer', null, { timeout: 30000 });
  await wait(300);
};
await tap('set-out');
await page.waitForFunction(() => window.__shikhar.flow.state === 'run', null, { timeout: 180000 });
await die();
await tap('revive-accept');
check('revive returns to the run with controls', (await state()) === 'run' && (await run(`!!document.querySelector('.sk[data-state=run] .sk-touch')`)));
await tap('pause');
await tap('abandon');
await tap('abandon-confirm');
await page.waitForFunction(() => window.__shikhar.flow.state === 'camp', null, { timeout: 180000 });
await tap('set-out');
await page.waitForFunction(() => window.__shikhar.flow.state === 'run', null, { timeout: 180000 });
await die();
const t0 = Date.now();
await page.waitForFunction(() => window.__shikhar.flow.runOverPhase === 'results', null, { timeout: 30000 });
const secs = (Date.now() - t0) / 1000;
check('countdown declines on its own', secs > 8 && secs < 16, `${secs.toFixed(1)} s`);

console.log(problems.length ? `PROBLEMS:\n${[...new Set(problems)].slice(0, 10).join('\n')}` : 'no console errors');
console.log(failed ? `${failed} checks FAILED` : 'all checks passed');
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
