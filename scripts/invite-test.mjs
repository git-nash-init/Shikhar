/**
 * What an invitation link does before anyone is asked: node scripts/invite-test.mjs
 *
 * On the web: an Android browser offers the app, others and framed pages do not. In the app: the
 * page is told that it runs in one, and links are handed to it the way the plugin does it. Android
 * itself has no part in this. Nothing leaves the computer: every other address is cut off.
 */
import { createRequire } from 'node:module';
import { createServer as createPage } from 'node:http';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

mkdirSync('shots', { recursive: true });
const checks = [];
const check = (name, good, detail = '') => {
  checks.push(!!good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};
const server = await createServer({ server: { port: 5900 + Math.floor(Math.random() * 90), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
const outer = createPage((_, res) => res.setHeader('content-type', 'text/html').end(`<iframe id="f" src="${base}?debug=1&mute=1&quality=low&join=BCDFGH" style="width:844px;height:390px"></iframe>`));
await new Promise((done) => outer.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ANDROID = devices['Pixel 7 landscape'].userAgent;
const IPHONE = devices['iPhone 14'].userAgent;

async function visit({ userAgent, size = [844, 390], query = '&join=BCDFGH', lang, name, app = null, url }) {
  const context = await browser.newContext({ ...(userAgent ? { userAgent } : {}), viewport: { width: size[0], height: size[1] } });
  await context.route((u) => u.hostname !== '127.0.0.1', (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.errors = [];
  page.files = [];
  page.said = [];
  page.on('console', (m) => ['warning', 'error'].includes(m.type()) && page.said.push(m.text().slice(0, 200)));
  page.on('request', (r) => page.files.push(r.url()));
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (app !== null) {
    await page.addInitScript(() => (window.CapacitorCustomPlatform = { name: 'android', plugins: {} }));
    // Stands in for the plugin that talks to Android: the link that started the app, and later ones.
    await page.route(/@capacitor_app\.js/, (route) => route.fulfill({ contentType: 'text/javascript', body: `
      const heard = [];
      window.__tap = (url) => heard.forEach((fn) => fn({ url }));
      export const App = { getLaunchUrl: async () => (${JSON.stringify(app)} ? { url: ${JSON.stringify(app)} } : undefined), addListener: async (name, fn) => { if (name === 'appUrlOpen') heard.push(fn); }, exitApp: async () => {} };` }));
  }
  await page.goto(url ?? `${base}?debug=1&mute=1&quality=low&seed=7${query}`, { timeout: 120_000 });
  const game = url ? page.frames().find((f) => f !== page.mainFrame()) : page;
  await game.waitForFunction(() => ['menu', 'camp'].includes(window.__shikhar?.flow?.state), null, { timeout: 120_000 });
  await game.evaluate(({ lang, name }) => {
    if (lang) { __shikhar.save.data.settings.language = lang; __shikhar.events.emit('settings:changed', {}); }
    if (name) __shikhar.save.module('party', { name: '' }).name = name;
  }, { lang, name });
  return Object.assign(page, { game });
}
const seen = (page, selector, ms = 20_000) => page.game.waitForSelector(selector, { state: 'visible', timeout: ms }).then(() => true, () => false);
const gone = async (page, selector) => (await page.game.$$(selector)).length === 0;
const APP = '[data-action="party-open-app"]';
const NAME = '[data-action="party-name"]';

try {
  // ---- on the web
  for (const [lang, size] of [['en', [844, 390]], ['hi', [640, 360]]]) {
    const page = await visit({ userAgent: ANDROID, lang, size });
    check(`an Android browser offers the app (${lang})`, await seen(page, APP));
    const link = await page.$eval(APP, (a) => ({ tag: a.tagName, href: a.getAttribute('href') }));
    const back = encodeURIComponent(`${base}?join=BCDFGH`);
    check('with a real link to the room, and the same page without the app', link.tag === 'A' && link.href === `intent://join?code=BCDFGH#Intent;scheme=shikhar;S.browser_fallback_url=${back};end`, link.href);
    check('the address no longer holds the code', !page.url().includes('join='));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `shots/invite-app-${lang}.png` });
    if (lang === 'hi') {
      // No app here: what the browser would do by itself is open the page again.
      await page.$eval(APP, (a) => { a.addEventListener('click', (e) => e.preventDefault()); a.click(); });
      await page.goto(`${base}?debug=1&mute=1&quality=low&join=BCDFGH`);
      check('without the app the player is not asked twice', (await seen(page, NAME, 60_000)) && (await gone(page, APP)));
    } else {
      await page.click('[data-action="party-stay"]');
      check('staying in the browser leads to the name step', await seen(page, NAME));
      await page.fill(NAME, 'Asha');
      await page.click('[data-action="party-name-go"]');
      check('and from there on to the room', await seen(page, '.skp-say'), await page.textContent('.skp-say p'));
      await seen(page, '.skp-say.is-trouble');
      await page.click('[data-action="party-trouble-close"]');
      await page.fill('[data-action="party-room-code"]', 'Climb with me! https://git-nash-init.github.io/Shikhar/?join=cdfghj');
      check('a pasted link becomes its code', (await page.inputValue('[data-action="party-room-code"]')) === 'CDFGHJ');
    }
    check('no errors', page.errors.length === 0, page.errors.join(' | '));
    await page.context().close();
  }
  for (const [who, o] of [['a computer', {}], ['an iPhone', { userAgent: IPHONE }], ["a framed page on Android", { userAgent: ANDROID, url: `http://127.0.0.1:${outer.address().port}/` }]]) {
    const page = await visit(o);
    check(`${who} goes straight to the name step`, (await seen(page, NAME, 60_000)) && (await gone(page, APP)));
    await page.context().close();
  }

  // ---- in the app, with a stand-in for Android
  const cold = await visit({ userAgent: ANDROID, app: 'shikhar://join?code=BCDFGH', query: '' });
  check('the app started by a link goes straight to the name step', (await seen(cold, NAME, 60_000)) && (await cold.evaluate(() => __shikharParty.panel.roomText)) === 'BCDFGH');
  await cold.reload();
  check('after a reload the same link is only offered', (await seen(cold, '.skp-notice', 60_000)) && (await gone(cold, '.skp-panel')));
  await cold.context().close();
  const page = await visit({ userAgent: ANDROID, app: '', query: '' });
  const files = () => page.files.filter((f) => /\/src\/net\/|supabase/.test(f)).length;
  const tap = (code) => page.evaluate((c) => __tap(`shikhar://join?code=${c}`), code);
  await page.waitForFunction(() => window.__tap);
  await page.waitForTimeout(3_500);
  check('the app alone loads nothing of the network', files() === 0);
  await page.evaluate(() => __shikhar.flow.toCamp().then(() => __shikhar.flow.startRun('route1')));
  await page.waitForFunction(() => __shikhar.flow.state === 'run', null, { timeout: 120_000 });
  await tap('BCDFGH');
  await page.waitForTimeout(1_500);
  check('a link tapped during a run changes nothing', (await page.evaluate(() => __shikhar.flow.state)) === 'run' && files() === 0 && (await gone(page, '.skp-panel, .skp-notice')));
  await page.evaluate(() => __shikhar.flow.toCamp());
  check('back at camp it is offered', await seen(page, '.skp-notice', 60_000), await page.textContent('.skp-notice p').catch(() => ''));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/invite-held.png' });
  await page.click('[data-action="notice-yes"]');
  check('and accepted, it leads to the name step', (await seen(page, NAME)) && (await gone(page, '.skp-notice')) && (await gone(page, APP)));
  await page.evaluate(() => { __shikharParty.modals.clear(); __shikhar.save.module('party', { name: '' }).name = 'Asha'; });
  await tap('CDFGHJ');
  check('tapped at camp, it leads straight to the room', (await seen(page, '.skp-say')) && (await page.evaluate(() => __shikharParty.panel.roomText)) === 'CDFGHJ');
  await page.evaluate(() => __shikharParty.modals.clear());
  await tap('AAAAAA');
  check('a code that cannot be one is refused', (await seen(page, '.sk-toast.is-on')) && (await gone(page, '.skp-panel')), await page.textContent('.sk-toast.is-on'));
  check('no errors in the app', page.errors.length === 0, page.errors.join(' | '));
} catch (error) {
  for (const c of browser.contexts()) for (const p of c.pages()) { await p.screenshot({ path: 'shots/invite-failed.png' }).catch(() => undefined); console.log(await p.evaluate(() => `${__shikhar.flow.state} ${document.querySelector('.skp-notices')?.outerHTML.slice(0, 400)}`).catch(() => ''), p.said?.join('\n')); }
  check('the test ran to its end', false, error.stack.slice(0, 700));
} finally {
  await browser.close();
  outer.close();
  await server.close();
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
