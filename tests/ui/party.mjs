/**
 * Pictures of every screen of playing together, with made-up friends and parties, so that long
 * names, full parties and every failure can be looked at: node tests/ui/party.mjs [out folder]
 * Nothing is asked of the online service. Writes shots/party/*.png and shots/party-sheet.png,
 * and fails when a button is cut off, a text runs out of its box or a word is missing.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');

const only = process.argv[2] ? new RegExp(process.argv[2]) : /./;
mkdirSync('shots/party', { recursive: true });
const server = await createServer({ server: { port: 5300 + Math.floor(Math.random() * 600), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
let failed = 0;
const fail = (text) => { failed++; console.log('FAIL', text); };
const taken = [];

/** Runs in the page: a party that answers like the real one but never connects. */
const helpers = () => {
  const NAMES = { en: ['Wwwwwwwwwwwwwwww', 'Binod', 'Maheshwari Devi1', 'Tenzing Norgay 2'], hi: ['श्रीकृष्णमूर्तिज', 'विनोद कुमार राणा', 'मैत्रेयी चट्टोपा', 'तेनज़िंग नोर्गे'] };
  const nobody = () => () => {};
  const ui = () => window.__shikharParty;
  window.T = {
    names: () => NAMES[__shikhar.i18n.language],
    party(o = {}) {
      const n = o.n ?? 4;
      const self = o.self ?? 0;
      const climbers = ['tara', 'dorje', 'kabir', 'meher'];
      const state = {
        phase: o.phase ?? 'lobby', mode: o.mode ?? 'online', code: o.mode === 'local' ? '' : 'BCDFGH', self, isHost: self === 0, partySize: n, runId: 0, secondsLeft: o.left ?? 0,
        setup: { routeId: o.route ?? 'route1', daily: o.daily ?? false, seed: 0 },
        members: T.names().slice(0, n).map((name, slot) => ({ slot, name, climber: climbers[slot], ready: slot === 0 || (o.ready ?? [true, true, true])[slot - 1], connected: slot !== o.away, loaded: true, host: slot === 0 })),
      };
      const party = { state, closed: false, heroes: o.heroes ?? [], ownRevive: o.ownRevive ?? 0, creatures: [], stats: {}, setReady() {}, setClimber() {}, setRoute() {}, remove() {}, start: () => true, cancelStart() {}, backToLobby() {}, leave() {}, send() {}, onEvent: nobody, onChange: nobody, onNotice: nobody, onResult: nobody, onClosed: nobody };
      ui().follow(party);
      ui().view = 'lobby';
      return party;
    },
    alone() { ui().follow(null); ui().busy = ui().trouble = null; },
    social(o = {}) {
      const names = T.names();
      const f = (i, presence, partySize = 0) => ({ id: `f${i}`, name: names[i % 4], friendCode: 'BCDFGHJK', presence, partySize });
      const friends = o.friends === false ? [] : [f(0, 'party', 2), f(1, 'camp'), f(2, 'run', 3), f(3, 'offline')];
      ui().net.social.state = {
        status: o.status ?? 'ready', me: o.me === false ? null : { name: names[0], friendCode: 'WMWMWMWM' }, friends,
        requests: o.friends === false ? [] : [{ id: 'r1', from: { id: 'r1', name: names[2], friendCode: 'BCDFGHJK' } }], sent: o.friends === false ? [] : [{ id: 's1', name: names[3] }], mail: [],
      };
      __shikhar.save.module('party', { name: '' }).name = names[0];
    },
    async open(view, tab) { const u = ui(); if (tab) u.tab = tab; u.trouble = u.busy = null; u.openPanel(view); await new Promise((r) => setTimeout(r, 60)); },
    clear() { ui().modals.clear(); T.alone(); for (const id of [...ui().notices.keys()]) ui().drop(id); },
  };
};

const SCREENS = {
  async name(p) { await p.evaluate(async () => { T.social({ me: false }); __shikhar.save.module('party', { name: '' }).name = ''; await T.open('name'); }); },
  async 'name-bad'(p) { await p.evaluate(async () => { T.social({ me: false }); __shikhar.save.module('party', { name: '' }).name = ''; await T.open('name'); document.querySelector('[data-action="party-name-go"]').click(); }); },
  async friends(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'friends'); }); },
  async 'friends-empty'(p) { await p.evaluate(async () => { T.social({ friends: false }); await T.open('home', 'friends'); }); },
  async 'friends-offline'(p) { await p.evaluate(async () => { T.social({ me: false, status: 'signedOut', friends: false }); await T.open('home', 'friends'); }); },
  async 'friend-more'(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'friends'); document.querySelector('[data-action="party-more"]').click(); }); },
  async 'friend-report'(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'friends'); document.querySelector('[data-action="party-more"]').click(); document.querySelector('[data-action="friend-report"]').click(); }); },
  async room(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'room'); }); },
  async 'room-busy'(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'room'); __shikharParty.busy = { key: 'party.joining', params: { code: 'BCDFGH' } }; __shikharParty.panel.sync(); }); },
  async local(p) { await p.evaluate(async () => { T.social(); await T.open('home', 'local'); }); },
  async 'local-show'(p) {
    await p.evaluate(async () => {
      T.social(); T.alone(); await T.open('home', 'local');
      document.querySelector('[data-action="party-local-host"]').click();
    });
    await p.waitForFunction(() => document.querySelector('canvas.skp-qr')?.width > 300, null, { timeout: 20000 });
  },
  async 'local-read'(p) { await p.evaluate(async () => { T.social(); await T.open('localJoin'); document.querySelector('[data-action="party-paste-go"]').click(); }); },
  async 'local-scan'(p) { await p.evaluate(async () => { T.social(); await T.open('localJoin'); document.querySelector('[data-action="party-scan"]').click(); }); await p.waitForTimeout(700); },
  async 'local-reply'(p) { await p.evaluate(async () => { T.social(); await T.open('localJoin'); __shikharParty.panel.localText = 'SHK1' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.repeat(7); __shikharParty.panel.sync(); }); await p.waitForTimeout(400); },
  async 'lobby-alone'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 1 }); await T.open('lobby'); }); },
  async 'lobby-host'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 4, ready: [true, false, true], away: 3, route: 'route2' }); await T.open('lobby'); }); },
  async 'lobby-go'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 4, daily: true }); await T.open('lobby'); }); },
  async 'lobby-guest'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 3, self: 1, ready: [false, true] }); await T.open('lobby'); }); },
  async 'lobby-guest-wait'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 2, self: 1, phase: 'results', mode: 'local' }); await T.open('lobby'); }); },
  async 'lobby-count'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 4, phase: 'countdown', left: 3 }); await T.open('lobby'); }); },
  async 'lobby-invite'(p) { await p.evaluate(async () => { T.social(); T.party({ n: 2 }); __shikharParty.asked.set('f1', performance.now() + 1e5); await T.open('invite'); }); },
  async notices(p) {
    await p.evaluate(async () => {
      T.social(); await T.open('home', 'room');
      const n = T.names();
      __shikharParty.mailCame({ id: 'm1', kind: 'invite', from: { id: 'f1', name: n[0] }, roomCode: 'BCDFGH', expiresAt: performance.now() + 118000, asked: false });
      __shikharParty.mailCame({ id: 'm2', kind: 'joinRequest', from: { id: 'f2', name: n[1] }, roomCode: '', expiresAt: performance.now() + 61000, asked: false });
    });
  },
  async delete(p) { await p.evaluate(async () => { T.social(); __shikharParty.openDelete(); }); },
  // The display of a run over the camp: what a party adds to it, with everything open at once.
  async 'z-hud'(p) {
    await p.evaluate(async () => {
      T.social();
      const hero = (slot, health, down) => ({ slot, health, down, fresh: true, x: __shikhar.player.position.x + 5 * slot, z: __shikhar.player.position.z, reviveProgress: down ? 0.5 : 0 });
      const party = T.party({ n: 4, phase: 'run', self: 1, away: 3, heroes: [hero(0, 0.25, false), hero(2, 0, true), hero(3, 1, false)] });
      __shikhar.coop = { host: false, self: 1, live: false, party, heroes: [], loaded() {} };
      document.querySelector('.sk').dataset.state = 'run';
      document.querySelector('.sk-screen-host').style.visibility = 'hidden';
      const { hud } = __shikharParty;
      hud.show(true); hud.openTray(1); hud.update(1);
    });
  },
  async 'z-results'(p) {
    await p.evaluate(async () => {
      T.social(); const party = T.party({ n: 4, phase: 'results', self: 1 });
      const { flow } = __shikhar;
      __shikhar.coop = { host: false, self: 1, live: false, party, heroes: [], loaded() {} };
      flow.lastCoop = { end: 'hostEnded', elapsed: 312, distance: 940, stageReached: 3, members: [0, 1, 2, 3].map((slot) => ({ slot, kills: 12 * slot + 3, revives: slot, downs: 3 - slot, damage: 4310 * slot + 88 })) };
      flow.lastResult = { outcome: 'abandoned', routeId: 'route3', daily: false, characterId: 'tara', score: 4200, isBest: false, distance: 940, progress: 0.6, elapsed: 312, kills: 15, stones: 120, relics: 1, stageReached: 3, newUnlocks: [], journalPages: [] };
      flow.setState('runOver'); flow.setPhase('results');
    });
    await p.waitForTimeout(600);
  },
  async camp(p) { await p.evaluate(async () => { T.social(); __shikharParty.dressEntry(); }); },
};
const ERRORS = ['notSetUp', 'offline', 'serviceBusy', 'noWebRtc', 'roomNotFound', 'roomFull', 'roomInRun', 'codeTaken', 'versionMismatch', 'removedByHost', 'badCode', 'inviteExpired', 'noLocalNetwork', 'timeout', 'timeoutLocal', 'connectionLost', 'hostLeft', 'flooding', 'worldMismatch', 'badName', 'notFriends', 'notFound', 'blocked', 'rateLimited', 'busy', 'failed'];
for (const code of ERRORS) {
  SCREENS[`error-${code}`] = (p) => p.evaluate(async (c) => { T.social(); await T.open('home', 'room'); const local = c === 'timeoutLocal'; __shikharParty.fail(local ? 'timeout' : c, () => {}, local); }, code);
}

/** Anything cut off, pushed out of the screen, or said as a raw key. */
const faults = () => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  const root = document.querySelector('.sk');
  const roots = [...document.querySelectorAll('.skp-panel, .skp-notices, .skp-hud, .sk-confirm, .skp-tally-page')].filter((e) => e.getClientRects().length);
  for (const r of roots) {
    for (const el of r.querySelectorAll('*')) {
      if (!el.getClientRects().length || el.closest('svg') || el.closest('.sk-round .sk-ic') || getComputedStyle(el).visibility === 'hidden') continue;
      const b = el.getBoundingClientRect();
      const scrolled = el.closest('.sk-scroll');
      if (!scrolled && b.width > 1 && !el.closest('.skp-route-art') && (b.left < -1 || b.top < -1 || b.right > W + 1 || b.bottom > H + 1)) out.push(`outside: ${el.className || el.tagName}`);
      const text = el.childElementCount === 0 ? el.textContent.trim() : '';
      if (!text) continue;
      if (/^(party|ui)\./.test(text)) out.push(`raw key: ${text}`);
      const ellipsis = getComputedStyle(el).textOverflow === 'ellipsis';
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !ellipsis) out.push(`too wide: "${text.slice(0, 40)}"`);
      if (ellipsis && el.scrollWidth > el.clientWidth + 1 && !/Wwww/.test(text)) out.push(`shortened: "${text.slice(0, 40)}"`);
      const button = el.closest('button');
      if (button) {
        const q = button.getBoundingClientRect();
        if (b.left < q.left - 1 || b.right > q.right + 1 || b.top < q.top - 3 || b.bottom > q.bottom + 3) out.push(`out of its button: "${text.slice(0, 40)}"`);
      }
    }
    const body = r.querySelector('.skp-body');
    if (body && body.firstElementChild.scrollHeight > body.clientHeight + 5 && !body.querySelector('.sk-scroll') && !root.querySelector('.skp-overlay.is-on')) out.push(`body too tall: ${body.firstElementChild.scrollHeight} in ${body.clientHeight}`);
    for (const s of r.querySelectorAll('.skp-seat, .skp-me, .skp-local-col')) if (s.scrollHeight > s.clientHeight + 2) out.push(`too tall: ${s.className} ${s.scrollHeight} in ${s.clientHeight}`);
  }
  return [...new Set(out)];
};

const SIZES = [[844, 390], [640, 360], [1915, 937]];
for (const [width, height] of SIZES) {
  const desktop = width > 1000;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: !desktop, isMobile: !desktop, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.route((url) => !url.href.startsWith(base), (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  await page.goto(`${base}?debug=1&mute=1&quality=low&seed=7`);
  await page.waitForFunction(() => window.__shikhar?.flow?.state === 'menu');
  if (only.test('title')) for (const lang of ['en', 'hi']) { await language(page, lang); await shoot(page, 'title', lang, width, height); }
  await language(page, 'en');
  await page.evaluate(() => { __shikhar.save.data.tutorialDone = true; for (const r of ['route2', 'route3']) __shikhar.save.data.routes && (__shikhar.save.data.routes[r] ??= {}); document.querySelector('[data-action="party"]').click(); });
  await page.waitForFunction(() => window.__shikharParty && __shikhar.flow.state === 'camp');
  await page.evaluate(helpers);
  await page.waitForTimeout(300);
  for (const lang of ['en', 'hi']) {
    await language(page, lang);
    for (const [name, show] of Object.entries(SCREENS)) {
      if (!only.test(name)) continue;
      await page.evaluate(() => T.clear());
      await show(page);
      await page.waitForTimeout(350);
      await shoot(page, name, lang, width, height);
      if (name.startsWith('z-')) {
        await page.evaluate(() => { document.querySelector('.sk').dataset.state = __shikhar.flow.state; document.querySelector('.sk-screen-host').style.visibility = ''; });
        await page.evaluate(() => { __shikhar.coop = null; __shikhar.flow.lastCoop = null; T.clear(); return __shikhar.flow.toCamp(); });
        await page.waitForFunction(() => __shikhar.flow.state === 'camp');
      }
    }
    await page.evaluate(() => T.clear());
  }
  await context.close();
}

async function language(page, lang) {
  await page.evaluate((l) => { __shikhar.save.data.settings.language = l; __shikhar.events.emit('settings:changed', {}); }, lang);
  await page.evaluate(() => document.fonts.ready);
}
async function shoot(page, name, lang, width, height) {
  const path = `shots/party/${name}-${lang}-${width}.png`;
  await page.screenshot({ path, timeout: 120_000 });
  taken.push({ path, label: `${name} ${lang} ${width}x${height}`, width });
  for (const fault of await page.evaluate(faults)) fail(`${name} ${lang} ${width}: ${fault}`);
}

// ---- one sheet of everything: too much for one address, so the page reads the files itself
const sheet = await (await browser.newContext({ viewport: { width: 1920, height: 1000 } })).newPage();
const cells = taken.map((s) => `<figure><img src="${s.path.split('/').pop()}"><figcaption>${s.label}</figcaption></figure>`).join('');
writeFileSync('shots/party/sheet.html', `<!doctype html><meta charset="utf-8"><style>body{margin:8px;background:#111;color:#ddd;font:12px sans-serif;display:grid;grid-template-columns:repeat(8,1fr);gap:6px;align-items:start}figure{margin:0}img{width:100%;display:block}</style>${cells}`);
await sheet.goto(pathToFileURL(resolve('shots/party/sheet.html')).href, { waitUntil: 'load', timeout: 180_000 });
await sheet.screenshot({ path: 'shots/party-sheet.png', fullPage: true, timeout: 180_000 });
await browser.close();
await server.close();
console.log(`${taken.length} pictures, ${failed} faults`);
process.exit(failed ? 1 : 0);
