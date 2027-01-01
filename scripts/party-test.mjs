/**
 * Playing together through the MENUS, by two players in two separate browsers on the LIVE online
 * service: node scripts/party-test.mjs [room] [friends] [local] [failures]   (all when none is named)
 *
 *   room     a name, a room code, the invitation link, ready, a whole run, the results with the tally, the lobby again
 *   friends  a friend code is added and accepted, an invitation, a request to join
 *   local    two texts are copied from one page and pasted into the other
 *   failures removed by the host, the host leaves, no internet: each with its message and a way on; after the
 *            internet is back, the first "Try again" has to work
 *
 * With --relay (and room) the two browsers are kept from finding a direct way to each other, as on some
 * mobile networks, so that everything passes through the online service.
 *
 * Nothing is called in the game to get there: everything is pressed and typed. Only the run itself
 * is cut short. Both test players are deleted in the end through Settings; whatever was left by a
 * failure is deleted with its own sign-in, and the service is asked whether anyone remains.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const relay = process.argv.includes('--relay');
const named = process.argv.slice(2).filter((a) => a !== '--relay');
const wants = (part) => named.length === 0 || named.includes(part);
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
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

/** Every sign-in that was made, for the clean-up. Never printed. */
const signIns = new Map();

async function player(who) {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, permissions: ['clipboard-read', 'clipboard-write'] });
  context.on('response', async (r) => {
    if (!/\/auth\/v1\/(signup|token)/.test(r.url()) || !r.ok()) return;
    const body = await r.json().catch(() => null);
    if (body?.access_token) signIns.set(body.user?.id, { token: body.access_token, key: r.request().headers().apikey, origin: new URL(r.url()).origin });
  });
  if (relay) {
    await context.addInitScript(() => {
      RTCPeerConnection.prototype.addIceCandidate = async () => undefined;
      const set = RTCPeerConnection.prototype.setRemoteDescription;
      RTCPeerConnection.prototype.setRemoteDescription = function (d) {
        return set.call(this, { type: d.type, sdp: d.sdp.replace(/^a=candidate:.*\r?\n/gm, '') });
      };
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.who = who;
  page.problems = [];
  /** Connections to the meeting place that were begun. */
  page.lines = 0;
  page.on('websocket', (socket) => /\/realtime\//.test(socket.url()) && page.lines++);
  // Signing out after the identity is gone is answered with 403: that is as it should be.
  page.on('console', (m) => m.type() === 'error' && !/\/auth\/v1\/logout/.test(m.location().url) && page.problems.push(`${m.text()} ${new URL(m.location().url || 'about:blank').pathname}`));
  page.on('pageerror', (e) => page.problems.push(`pageerror: ${e.message}`));
  await page.addInitScript({ path: resolve(here, 'playtest-bot.js') });
  return page;
}

async function open(page, query = '') {
  await page.goto(`${base}?debug=1&mute=1&quality=low&seed=20260${query}`, { waitUntil: 'load', timeout: 120_000 });
  await page.waitForFunction(() => window.__shikhar && !document.getElementById('boot-splash'), null, { polling: 200, timeout: 120_000 });
  await page.evaluate(() => {
    window.__timer = setInterval(() => {
      const { flow, coop } = __shikhar;
      __bot.draw = flow.state === 'run' && !!coop && !coop.live;
      __bot.frames(1);
      __bot.draw = false;
    }, 33);
  });
}
const press = (page, action) => page.evaluate(async (a) => {
  // Pressed like a finger would: only what is on the screen, on top and not greyed out.
  for (let i = 0; i < 200; i++) {
    const el = [...document.querySelectorAll(`[data-action="${a}"]`)].find((e) => e.getClientRects().length && !e.disabled);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      if (top && (el.contains(top) || top === el)) {
        el.click();
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`nothing to press: ${a}; on screen: ${[...document.querySelectorAll('[data-action]')].filter((e) => e.getClientRects().length).map((e) => e.dataset.action + (e.disabled ? '(off)' : '')).join(' ')}; ${document.querySelector('.skp-say')?.textContent ?? ''}`);
}, action);
const type = (page, action, text) => page.locator(`[data-action="${action}"]`).fill(text);
const sees = async (page, selector, ms = 30_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length), selector)) return true;
    await wait(100);
  }
  return false;
};
const until = async (page, condition, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(`!!(${condition})`)) return true;
    await wait(100);
  }
  return false;
};
const words = (page, selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent.trim()).join(' | '), selector);
const shoot = async (page, name) => {
  await page.evaluate(() => { __bot.draw = true; __bot.frames(2); __bot.draw = false; });
  await page.screenshot({ path: `shots/party-live-${name}-${page.who}.png`, timeout: 60_000 });
};
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());

const a = await player('a');
const b = await player('b');
const inLobby = (n) => `document.querySelectorAll('.skp-seat:not(.is-free)').length === ${n}`;
let codeA = '';
try {
  // ---- first use
  await open(a);
  const solo = await a.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/src\/net\/|supabase/.test(r.name)).length);
  check('before "Play with friends" nothing of the network is loaded', solo === 0, `${solo} files`);
  await press(a, 'party');
  check('the name comes first', await sees(a, '[data-action="party-name"]'));
  await type(a, 'party-name', 'x');
  await press(a, 'party-name-go');
  check('a name that is too short is explained', /2/.test(await words(a, '.skp-problem')), await words(a, '.skp-problem'));
  await type(a, 'party-name', 'Test Asha');
  await press(a, 'party-name-go');
  check('a friend code is shown', await sees(a, '.skp-me-code'), await words(a, '.skp-me'));
  codeA = (await words(a, '.skp-me-code b')).trim();
  await press(a, 'party-copy-friend');
  check('and can be copied', (await clip(a)) === codeA);

  await room();
  if (wants('friends')) await friends();
  if (wants('local')) await local();
  if (wants('failures')) await failures();
} catch (error) {
  check('the test ran to its end', false, error.stack.slice(0, 900));
  for (const page of [a, b]) await page.screenshot({ path: `shots/party-live-failed-${page.who}.png` }).catch(() => undefined);
} finally {
  // ---- nobody stays behind
  for (const page of [a, b]) {
    try {
      await page.evaluate(() => { __shikhar.net?.party?.leave(); });
      if (await page.evaluate(() => __shikhar.flow.state !== 'camp')) await page.evaluate(() => __shikhar.flow.toCamp());
      await until(page, "__shikhar.flow.state === 'camp'");
      await page.evaluate(() => __shikharParty.modals.clear());
      await press(page, 'settings');
      await press(page, 'party-delete');
      await press(page, 'party-delete-go');
      const done = await until(page, "!document.querySelector('[data-action=\"party-delete-go\"]') && !!document.querySelector('[data-action=\"party-delete-close\"]')", 20_000);
      check(`player ${page.who} is deleted through Settings`, done, await words(page, '.sk-confirm p'));
      await shoot(page, 'deleted');
    } catch (error) {
      check(`player ${page.who} is deleted through Settings`, false, error.message.slice(0, 400));
    }
  }
  let left = 0;
  const ask = (s, path, method = 'GET') => a.request.fetch(`${s.origin}${path}`, { method, headers: { apikey: s.key, authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, ...(method === 'POST' ? { data: {} } : {}) });
  for (const s of signIns.values()) {
    let still = await ask(s, '/auth/v1/user');
    if (still.ok()) {
      await ask(s, '/rest/v1/rpc/delete_me', 'POST');
      still = await ask(s, '/auth/v1/user');
      check('a player left behind had to be deleted by hand', false);
    }
    if (still.status() !== 403 && still.status() !== 401) left++;
  }
  check('none of the test players remains on the service', left === 0, `${signIns.size} were made, ${left} remain`);
  for (const page of [a, b]) check(`no errors in page ${page.who}`, page.problems.length === 0, page.problems.slice(0, 3).join(' | ').slice(0, 400));
  await browser.close();
  await server.close();
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);

async function room() {
  await press(a, 'party-tab-room');
  await press(a, 'party-host');
  check('the host stands in the lobby', await until(a, inLobby(1)), await words(a, '.skp-say'));
  const code = await a.evaluate(() => document.querySelector('.skp-strip').dataset.code);
  await press(a, 'party-copy-room');
  const text = await clip(a);
  check('the text to share has the link with the code', text.includes(`?join=${code}`), text);

  // The other one opens the link, as from a messenger.
  await open(b, `&join=${code}`);
  check('the link leads to the name step', await sees(b, '[data-action="party-name"]'));
  await type(b, 'party-name', 'बिनोद टेस्ट');
  await press(b, 'party-name-go');
  check('and then straight into the lobby', (await until(b, inLobby(2))) && (await until(a, inLobby(2))), `${await words(a, '.skp-seat-name')} / ${await words(b, '.skp-say')}`);
  check('the address no longer holds the code', !(await b.evaluate(() => location.href)).includes('join='));

  // Out again, and in by typing it: first wrong, then right.
  await press(b, 'party-leave');
  check('who leaves is back at the three ways', await sees(b, '[data-action="party-room-code"]'));
  await until(a, inLobby(1));
  await type(b, 'party-room-code', 'BBBBBB');
  await press(b, 'party-join');
  check('a wrong code is explained, with a way on', await sees(b, '.skp-say.is-trouble', 40_000), await words(b, '.skp-say p'));
  await press(b, 'party-way-fix');
  await type(b, 'party-room-code', code.toLowerCase());
  await press(b, 'party-join');
  check('the code typed by hand leads in', (await until(b, inLobby(2))) && (await until(a, inLobby(2))), await words(b, '.skp-say'));
  if (!wants('room')) return;
  check('the start waits for everyone', await a.evaluate(() => document.querySelector('[data-action="party-start"]').disabled));
  await press(b, 'party-ready');
  await until(a, "!document.querySelector('[data-action=\"party-start\"]').disabled");
  await shoot(a, 'lobby');
  await shoot(b, 'lobby');
  await press(a, 'party-start');
  check('the countdown shows on both', (await sees(a, '.skp-countdown.is-on', 5000)) && (await sees(b, '.skp-countdown.is-on', 5000)));
  const on = await Promise.all([a, b].map((p) => until(p, '__shikhar.coop?.live', 240_000)));
  check('the run starts by itself for both', on.every(Boolean), JSON.stringify(await a.evaluate(() => __shikhar.net.party?.stats)));
  if (relay) check('through the relay', (await b.evaluate(() => __shikhar.net.party.stats.route)) === 'relay');
  await wait(1200);
  check('each sees the other in the display', (await words(a, '.skp-mate.is-on b')) === 'बिनोद टेस्ट' && (await words(b, '.skp-mate.is-on b')) === 'Test Asha');

  await a.evaluate(() => { window.__marks = []; __shikhar.net.party.onEvent((e) => __marks.push(e.type)); });
  await press(b, 'party-signal');
  await shoot(b, 'signals');
  await press(b, 'ping-danger');
  check('a mark is seen by the other', await until(a, "window.__marks?.includes('ping')", 5000));
  // B falls, A helps.
  await Promise.all([a.evaluate(() => __bot.teleport(44, -5)), b.evaluate(() => __bot.teleport(44, 2))]);
  await wait(700);
  await b.evaluate(() => __shikhar.gameplay.damagePlayer(999, 'fall'));
  check('who is down reads that help can come', await sees(b, '.skp-band.is-down.is-on', 6000), await words(b, '.skp-band b, .skp-band > span'));
  check('and the other reads whom to help', await until(a, "document.querySelector('.skp-band.is-on b')?.textContent.includes('बिनोद')", 6000), await words(a, '.skp-band b'));
  await shoot(a, 'help');
  await shoot(b, 'down');
  await a.evaluate(() => { const v = __shikhar.net.party.heroes[0]; __bot.teleport(v.z, v.x - __shikhar.world.pathCenterX(v.z) - 1.1); });
  check('the bar fills', await sees(b, '.skp-band.has-bar', 6000));
  await shoot(b, 'helped');
  check('and they are up again', await until(b, '!__shikhar.gameplay.run.down', 10_000));
  // Whoever was just helped up cannot be hurt for a moment.
  await wait(4500);
  await Promise.all([a, b].map((p) => p.evaluate(() => __shikhar.gameplay.damagePlayer(9999, 'fall'))));
  const over = await Promise.all([a, b].map((p) => sees(p, '.sk-results', 40_000)));
  await wait(500);
  await Promise.all([a, b].map((p) => p.locator('.sk-results h2').first().click({ force: true })));
  const tally = await Promise.all([a, b].map((p) => sees(p, '.skp-tally', 5000)));
  check('the results show the party tally on both', over.every(Boolean) && tally.every(Boolean), await words(a, '.skp-tally'));
  await a.evaluate(() => document.querySelector('.skp-tally').scrollIntoView());
  await shoot(a, 'results');
  const friends = await Promise.all([a, b].map((p) => p.evaluate(() => __shikhar.save.data.modules.meta.life)));
  check('the climb and the help count for the achievements', friends[0].coopRuns === 1 && friends[1].coopRuns === 1 && friends[0].coopRevives === 1 && !friends[1].coopRevives, JSON.stringify(friends.map((t) => [t.coopRuns, t.coopRevives])));
  await press(a, 'retry');
  await press(b, 'retry');
  check('"Back to the party" leads both to the lobby', (await until(a, inLobby(2), 40_000)) && (await until(b, inLobby(2), 40_000)) && (await until(b, "!document.querySelector('[data-action=\"party-ready\"]')?.disabled")));
}

async function friends() {
  await press(b, 'party-leave');
  await until(a, inLobby(1));
  await press(a, 'party-leave');
  for (const page of [a, b]) await press(page, 'party-tab-friends');
  await type(b, 'party-friend-code', codeA);
  await press(b, 'party-add');
  check('the request is listed as sent', await sees(b, '.skp-row.is-sent'), await words(b, '.skp-problem'));
  check('and comes in at the other', await sees(a, '.skp-row.is-request', 30_000));
  await press(a, 'party-request-yes');
  const both = await Promise.all([a, b].map((p) => until(p, "document.querySelector('.skp-row.is-camp, .skp-row.is-online')", 40_000)));
  check('both are friends and see each other at camp', both.every(Boolean), `${await words(a, '.skp-row')} / ${await words(b, '.skp-row')}`);
  await shoot(a, 'friends');
  await press(a, 'party-invite');
  check('inviting makes a room', await until(a, inLobby(1)), await words(a, '.skp-say'));
  check('the invitation arrives', await sees(b, '.skp-notice', 40_000), await words(b, '.skp-notice p'));
  await shoot(b, 'invited');
  await press(b, 'notice-yes');
  check('accepting it leads into the lobby', (await until(b, inLobby(2))) && (await until(a, inLobby(2))), await words(b, '.skp-say'));
  await press(b, 'party-leave');
  await until(a, inLobby(1));
  await press(b, 'party-tab-friends');
  check('the friend is shown with a party', await sees(b, '[data-action="party-ask"]', 40_000), await words(b, '.skp-row'));
  await press(b, 'party-ask');
  check('the request to join arrives', await sees(a, '.skp-notice', 40_000), await words(a, '.skp-notice p'));
  await press(a, 'notice-yes');
  check('and letting them in brings them into the lobby by itself', (await until(b, inLobby(2), 60_000)) && (await until(a, inLobby(2))), await words(b, '.skp-say'));
}

async function local() {
  await press(b, 'party-leave');
  await until(a, inLobby(1));
  await press(a, 'party-leave');
  for (const page of [a, b]) await press(page, 'party-tab-local');
  await press(a, 'party-local-host');
  check('a code to scan is drawn', await until(a, "document.querySelector('canvas.skp-qr')?.width > 300", 20_000));
  await press(a, 'party-copy-local');
  const offer = await clip(a);
  await press(b, 'party-local-join');
  await type(b, 'party-paste', 'hello');
  await press(b, 'party-paste-go');
  check('a wrong text is explained', await sees(b, '.skp-problem', 5000), await words(b, '.skp-problem'));
  await type(b, 'party-paste', `Here it is: ${offer}`);
  await press(b, 'party-paste-go');
  check('the other page answers with its own code', await sees(b, '.skp-waiting', 20_000), await words(b, '.skp-problem'));
  await shoot(b, 'local');
  await press(b, 'party-copy-local');
  const answer = await clip(b);
  check('which is another one', answer.startsWith('SHK1') && answer !== offer);
  await shoot(a, 'local');
  await type(a, 'party-paste', answer);
  await press(a, 'party-paste-go');
  check('pasted back, both stand in one lobby', (await until(a, inLobby(2))) && (await until(b, inLobby(2))), `${await words(a, '.skp-say, .skp-problem')} / ${await words(b, '.skp-say, .skp-problem')}`);
  const stats = await a.evaluate(() => ({ mode: __shikhar.net.party.state.mode, route: __shikhar.net.party.stats }));
  check('over a direct connection', stats.mode === 'local', JSON.stringify(stats));
}

/** Begins with both in one party, whatever came before. */
async function failures() {
  const trouble = async (page, name, word) => {
    const shown = await sees(page, '.skp-say.is-trouble', 40_000);
    const text = await words(page, '.skp-say p');
    check(name, shown && word.test(text), `${text} [${await words(page, '.skp-say .sk-btn-label')}]`);
    return shown;
  };
  await press(a, 'party-remove');
  await press(a, 'party-remove-yes');
  await trouble(b, 'who is removed is told so', /removed you/);
  await press(b, 'party-trouble-close');
  await until(a, inLobby(1));
  await press(a, 'party-leave');
  await press(a, 'party-tab-room');
  await press(a, 'party-host');
  await until(a, inLobby(1));
  const code = await a.evaluate(() => document.querySelector('.skp-strip').dataset.code);
  await press(b, 'party-tab-room');
  await type(b, 'party-room-code', code);
  await press(b, 'party-join');
  await until(b, inLobby(2));
  await press(a, 'party-leave');
  await trouble(b, 'when the host leaves, the guest is told so', /host left/);
  await press(b, 'party-trouble-close');
  // The internet goes and comes back. First with nothing open but the line that was used a moment ago,
  // and for long enough that the library has begun to wait ten seconds between its own attempts.
  await press(a, 'party-host');
  await until(a, inLobby(1));
  const open = await a.evaluate(() => document.querySelector('.skp-strip').dataset.code);
  await b.context().setOffline(true);
  await type(b, 'party-room-code', open);
  await press(b, 'party-join');
  await trouble(b, 'without the internet it says so', /internet/i);
  const gone = b.lines;
  for (const end = Date.now() + 110_000; b.lines < gone + 3 && Date.now() < end; ) await wait(50);
  await wait(300);
  await b.context().setOffline(false);
  let asked = Date.now();
  await press(b, 'party-way-retry');
  check('back on the internet, the first "Try again" leads into the room', (await until(b, `document.querySelector('.skp-say.is-trouble') || ${inLobby(2)}`, 40_000)) && (await until(b, inLobby(2), 500)), `${Date.now() - asked} ms ${await words(b, '.skp-say p')}`);
  if (relay) {
    // Then out of a room: the connection to the party itself is lost. (Only the online line is cut here,
    // so a party on a direct one would not notice.)
    await until(a, inLobby(2));
    await b.context().setOffline(true);
    await trouble(b, 'a party that is lost with the internet is explained', /connection to the party was lost|internet/i);
    await b.context().setOffline(false);
    asked = Date.now();
    await press(b, 'party-way-retry');
    check('and the first "Try again" leads back into it', (await until(b, `document.querySelector('.skp-say.is-trouble') || ${inLobby(2)}`, 40_000)) && (await until(b, inLobby(2), 500)), `${Date.now() - asked} ms ${await words(b, '.skp-say p')}`);
  }
  await press(b, 'party-leave');
  await until(a, inLobby(1));
  await type(b, 'party-room-code', 'BBBBBB');
  await press(b, 'party-join');
  await trouble(b, 'a room that is not there is still said not to be there', /No room with this code/);
  await press(b, 'party-trouble-close');
  await press(b, 'party-host');
  check('back on the internet, a room can be made again', await until(b, inLobby(1)), await words(b, '.skp-say'));
  // What the browser itself wrote about the missing internet is no fault of the game.
  b.problems = b.problems.filter((p) => !/ERR_INTERNET_DISCONNECTED/.test(p));
}
