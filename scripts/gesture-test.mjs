/**
 * The dance and the snowball between two players: two pages of one headless Chromium over real
 * WebRTC data channels that meet through BroadcastChannel. Nothing leaves this computer.
 *
 *   node scripts/gesture-test.mjs            about a minute; ... --quality medium for another tier
 *
 * The host has earned both gestures, the guest none. The host sends each from the signal tray; the
 * guest must see the host's climber do it, and the host their own. Pictures go to shots/gesture-coop-*.png
 * and together to shots/gesture-coop-sheet.png.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const quality = args.includes('--quality') ? args[args.indexOf('--quality') + 1] : 'low';
mkdirSync('shots', { recursive: true });

const checks = [];
const check = (name, good, detail = '') => {
  checks.push(!!good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  (${detail})` : ''}`);
  return good;
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const server = await createServer({ server: { port: 5800 + Math.floor(Math.random() * 90), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const requests = [];
context.on('request', (r) => {
  if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) requests.push(r.url());
});

async function openPage(role) {
  const page = await context.newPage();
  page.setDefaultTimeout(240_000);
  page.problems = [];
  page.on('console', (m) => m.type() === 'error' && page.problems.push(m.text()));
  page.on('pageerror', (e) => page.problems.push(`pageerror: ${e.message}`));
  await page.addInitScript({ path: resolve(here, 'playtest-bot.js') });
  await page.goto(`${base}?coop=${role}&room=TEST02&party=2&autostart=route1&seed=20260&mute=1&quality=${quality}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shikhar && !document.getElementById('boot-splash'), null, { polling: 200 });
  // Only the host has earned the gestures.
  if (role === 'host') await page.evaluate(() => __shikhar.progress.unlockWardrobe());
  await page.evaluate(() => {
    window.__timer = setInterval(() => {
      const { flow, coop } = __shikhar;
      __bot.draw = flow.state === 'run' && !!coop && !coop.live;
      __bot.frames(1);
      __bot.draw = false;
    }, 33);
  });
  return page;
}

const until = async (page, condition, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(`!!(${condition})`)) return true;
    await wait(60);
  }
  return false;
};
const pages = [];
const both = (fn, arg) => Promise.all(pages.map((p) => p.evaluate(fn, arg)));
const pictures = [];
async function shoot(name) {
  for (const [i, page] of pages.entries()) {
    await page.evaluate(() => {
      __bot.draw = true;
      __bot.frames(1);
      __bot.draw = false;
    });
    const path = `shots/gesture-coop-${name}-${i === 0 ? 'host' : 'guest'}.png`;
    await page.screenshot({ path });
    pictures.push({ path, label: `${name} · ${i === 0 ? "host's own screen" : "guest's screen"}` });
  }
}
/** The clip of the host's climber as the guest sees it, and on the host's own page. */
const clips = async () => [
  await pages[0].evaluate(() => __shikhar.player.gesturing ?? 'idle'),
  await pages[1].evaluate(() => __shikharCoop.figures[0].rig.rig.clip),
];
const ballOn = (page) => page.evaluate(() => __shikhar.render.scene.children.filter((o) => o.name === 'snowball').map((o) => (o.visible && o.scale.x > 0.1 ? 1 : 0)).join(''));

try {
  pages.push(await openPage('host'));
  pages.push(await openPage('join'));
  const [host, guest] = pages;
  const started = (await Promise.all(pages.map((p) => until(p, '__shikhar.coop?.live', 240_000)))).every(Boolean);
  check('both are on the mountain', started);
  if (!started) throw new Error('no run');
  await wait(1200);

  const warmed = await both(() => Math.max(...__shikhar.render.renderer.info.programs.map((p) => p.id)));
  const made = await both(() => ({ objects: __shikhar.render.scene.children.length, geometries: __shikhar.render.renderer.info.memory.geometries }));

  const offered = await both(() => [...document.querySelectorAll('[data-action^="emote-"]')].filter((b) => !b.classList.contains('is-off')).map((b) => b.dataset.action.slice(6)));
  check('the tray offers the gestures only to the player who has earned them', offered[0].includes('dance') && offered[0].includes('snowball') && offered[0].length === 8 && offered[1].length === 6 && !offered[1].includes('dance'), `host ${offered[0].length}, guest ${offered[1].length}`);

  await shoot('0-before');
  for (const kind of ['dance', 'snowball']) {
    // Through the tray, as a player would.
    await host.evaluate(() => document.querySelector('[data-action="party-signal"]').click());
    await wait(150);
    if (kind === 'dance') {
      await host.evaluate(() => {
        __bot.draw = true;
        __bot.frames(1);
        __bot.draw = false;
      });
      await host.screenshot({ path: 'shots/gesture-coop-tray-host.png' });
    }
    await host.evaluate((k) => document.querySelector(`[data-action="emote-${k}"]`).click(), kind);
    const own = await until(host, `__shikhar.player.gesturing === '${kind}'`, 2_000);
    const seen = await until(guest, `__shikharCoop.figures[0].rig.rig.clip === '${kind}'`, 3_000);
    check(`the host's own climber starts the ${kind}`, own);
    check(`the guest sees the host's climber start the ${kind}`, seen);
    const sign = await guest.evaluate(() => __shikharCoop.signs.gesturing(__shikharCoop.figures[0].slot));
    check(`and the ${kind} sign is over their head`, sign);
    const length = kind === 'dance' ? 7.2 : 4.5;
    let flew = [false, false];
    const at = Date.now();
    for (const [n, moment] of (kind === 'dance' ? [1.0, 2.6, 4.4] : [1.3, 2.5]).entries()) {
      await wait(Math.max(0, at + moment * 1000 - Date.now()));
      await shoot(`${kind}-${n + 1}`);
    }
    while (Date.now() < at + (length + 2.5) * 1000) {
      if (kind === 'snowball') {
        const on = await Promise.all(pages.map(ballOn));
        flew = flew.map((f, i) => f || on[i].includes('1'));
      }
      const [, theirs] = await clips();
      if (theirs === 'idle' && Date.now() > at + length * 1000 - 500) break;
      await wait(60);
    }
    const seconds = (Date.now() - at) / 1000;
    const after = [await host.evaluate(() => __shikhar.player.gesturing ?? 'idle'), (await clips())[1]];
    check(`both come back to rest after the ${kind}`, after.join() === 'idle,idle' && seconds > length - 1 && seconds < length + 2.4, `${seconds.toFixed(1)} s, ${after.join()}`);
    if (kind === 'snowball') check('a snowball was in the hand or in the air on both pages', flew.every(Boolean), flew.join());
    await wait(400);
  }

  // Walking on ends it for both.
  await host.evaluate(() => document.querySelector('[data-action="party-signal"]').click());
  await host.evaluate(() => document.querySelector('[data-action="emote-dance"]').click());
  await until(guest, "__shikharCoop.figures[0].rig.rig.clip === 'dance'", 3_000);
  await host.evaluate(() => (window.__steer = setInterval(() => __bot.push(0, 1, 1), 33)));
  const ended = (await until(host, "__shikhar.player.gesturing === null", 2_000)) && (await until(guest, "__shikharCoop.figures[0].rig.rig.clip === 'gait'", 3_000));
  await wait(900);
  await host.evaluate(() => {
    clearInterval(window.__steer);
    __shikhar.input.setMove(0, 0);
  });
  await wait(1500);
  const rest = [await host.evaluate(() => __shikhar.player.gesturing ?? 'idle'), (await clips())[1]];
  check('walking on ends the dance on both pages, and it does not come back', ended && rest.join() === 'idle,idle', rest.join());

  const now = await both(() => ({ objects: __shikhar.render.scene.children.length, geometries: __shikhar.render.renderer.info.memory.geometries }));
  check('nothing was built during play', JSON.stringify(now) === JSON.stringify(made), `${JSON.stringify(made)} -> ${JSON.stringify(now)}`);
  const shaders = await both(() => Math.max(...__shikhar.render.renderer.info.programs.map((p) => p.id)));
  check('no shader was made during play', JSON.stringify(shaders) === JSON.stringify(warmed), warmed.join());
  check('nothing was asked of the internet', requests.length === 0, requests.slice(0, 3).join(' '));
  const problems = pages.flatMap((p) => p.problems);
  check('no errors in any page', problems.length === 0, problems.slice(0, 4).join(' | '));

  const page = await browser.newPage({ viewport: { width: 1240, height: Math.ceil(pictures.length / 2) * 310 } });
  const cells = pictures.map((p) => `<figure><img src="data:image/png;base64,${readFileSync(p.path).toString('base64')}"><figcaption>${p.label}</figcaption></figure>`).join('');
  await page.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:1fr 1fr;gap:6px;font:14px sans-serif;color:#fff}figure{margin:0}img{width:100%;display:block}figcaption{padding:2px 6px}</style>${cells}`);
  await page.screenshot({ path: 'shots/gesture-coop-sheet.png', fullPage: true });
} catch (error) {
  check('the test ran to its end', false, error.stack);
  console.log(pages.map((p) => p.problems.slice(0, 5)));
} finally {
  await browser.close();
  await server.close();
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
