/**
 * Real browser test of the network layer: two pages of one headless Chromium play a short
 * run over real WebRTC data channels, once meeting through BroadcastChannel and once by
 * passing the two local-mode texts from page to page. Nothing leaves this computer.
 *
 *   node scripts/net-test.mjs            about 40 seconds
 *   node scripts/net-test.mjs --slow     also lets the answer lie around for 40 s before it is "scanned"
 *   ... --no-network                     expects to be run where Chromium finds no network address
 *                                        (Linux, as root: see docs/MULTIPLAYER.md): the room code must fall
 *                                        back to the relay and local mode must say so
 *
 * No special browser flags are needed.
 */
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(tmpdir(), 'shikhar-net-'));
const slow = process.argv.includes('--slow');
const noNetwork = process.argv.includes('--no-network');
const route = noNetwork ? 'relay' : 'direct';

const checks = [];
const check = (name, good, detail = '') => {
  checks.push(good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};

/** Runs in the page: one player with a frame loop and a log. */
const pageScript = `
import { createNet, qrMatrix } from './net.js';
const net = createNet({ dev: true, storage: sessionStorage, config: { supabaseUrl: '', supabaseKey: '' } });
const log = { events: [], notices: [], results: [], closed: null, error: null };
const hero = { x: 0, y: 2, z: 100, vx: 0, vy: 0, vz: 0, facing: 0, state: 'walk', stateSeq: 0, health: 1, warmth: 1, stamina: 1, down: false, invulnerable: false, lantern: false, grounded: true, carrying: false, busy: false };
const wolves = [];
let last = performance.now();
// A timer, because a page in the background gets no animation frames.
setInterval(() => {
  const now = performance.now();
  if (net.party) { net.party.sendHero(hero); if (net.party.state.isHost) net.party.publish(wolves); }
  net.update((now - last) / 1000);
  last = now;
}, 16);
net.onParty((p) => {
  if (!p) return;
  p.onEvent((e) => log.events.push(structuredClone(e)));
  p.onNotice((n) => log.notices.push(n));
  p.onResult((r) => log.results.push(r));
  p.onClosed((why) => (log.closed = why));
});
Object.assign(window, { net, log, hero, wolves, qrMatrix });
window.ready = true;
`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
const server = createServer((req, res) => {
  const file = join(out, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
  if (!file.startsWith(out) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});

let browser;
try {
  await build({
    root, configFile: false, logLevel: 'warn',
    build: { outDir: out, emptyOutDir: false, minify: true, target: 'es2020', lib: { entry: join(root, 'src/net/index.ts'), formats: ['es'], fileName: () => 'net.js' }, rollupOptions: { output: { chunkFileNames: '[name].js' } } },
  });
  writeFileSync(join(out, 'index.html'), '<!doctype html><script type="module" src="page.js"></script>');
  writeFileSync(join(out, 'page.js'), pageScript);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}/`;

  browser = await chromium.launch();
  const open = async () => {
    const context = await browser.newContext();
    const pages = [await context.newPage(), await context.newPage()];
    for (const page of pages) {
      page.on('pageerror', (error) => check(`page error: ${error.message}`, false));
      await page.goto(url);
      await page.waitForFunction(() => window.ready);
    }
    return { context, pages };
  };

  /** From the lobby to the results. */
  const play = async (host, guest, title) => {
    await guest.evaluate(() => net.party.setReady(true));
    await host.waitForFunction(() => net.party.state.members[1]?.ready);
    check(`${title}: the run starts`, await host.evaluate(() => net.party.start()));
    for (const p of [host, guest]) {
      await p.waitForFunction(() => net.party.state.phase === 'loading', null, { timeout: 8000 });
      await p.evaluate(() => net.party.loaded(1234));
    }
    for (const p of [host, guest]) await p.waitForFunction(() => net.party.state.phase === 'run', null, { timeout: 8000 });
    const seeds = await Promise.all([host, guest].map((p) => p.evaluate(() => net.party.state.setup.seed)));
    check(`${title}: the same seed`, seeds[0] === seeds[1] && seeds[0] > 0, String(seeds[0]));
    await guest.evaluate(() => Object.assign(hero, { x: 3, z: 120 }));
    await host.evaluate(() => {
      Object.assign(hero, { x: -2, z: 118 });
      wolves.push({ id: 5, kind: 'wolf', boss: false, position: { x: 4, z: 121 }, heading: 1, speed: 0, lift: 0, state: 'chase', stateTime: 0, stateSpan: 0, attack: null, aimX: 0, aimZ: 0, health: 30, maxHealth: 36, alerted: true, enraged: false, phase: 0 });
      net.party.sendHost('creatureSpawned', { id: 5, kind: 'wolf', x: 4, z: 121, heading: 1, maxHealth: 36, boss: false, difficulty: 1 });
      for (let i = 0; i < 50; i++) net.party.sendHost('stage', { index: i, time: net.party.time });
    });
    await guest.waitForTimeout(2500);
    const seen = await guest.evaluate(() => ({ hero: { ...net.party.heroes[0] }, wolf: { ...net.party.creatures[0] }, stages: log.events.filter((e) => e.type === 'stage').map((e) => e.data.index), stats: { ...net.party.stats } }));
    check(`${title}: the guest sees the host`, Math.abs(seen.hero.x + 2) < 0.1 && Math.abs(seen.hero.z - 118) < 0.1);
    check(`${title}: the guest sees the wolf`, seen.wolf.id === 5 && Math.abs(seen.wolf.x - 4) < 0.1 && Math.abs(seen.wolf.health - 30) < 0.2);
    check(`${title}: 50 events, once and in order`, seen.stages.join() === [...Array(50).keys()].join());
    await guest.evaluate(() => net.party.send('strike', { targets: [5], damage: 12, dir: 0 }));
    await host.waitForFunction(() => log.events.some((e) => e.type === 'strike' && e.data.targets[0] === 5 && e.from === 1), null, { timeout: 3000 });
    check(`${title}: the guest's blow reaches the host`, true);
    check(`${title}: connected the expected way`, seen.stats.route === route, `${seen.stats.route}, round trip ${seen.stats.rtt.toFixed(1)} ms, ${Math.round(seen.stats.bytesInPerSecond)} B/s in, ${Math.round(seen.stats.bytesOutPerSecond)} B/s out, drawn ${Math.round(seen.stats.delay)} ms late`);
    await host.evaluate(() => net.party.endRun('summit', { elapsed: 60, distance: 400, stageReached: 1 }));
    await guest.waitForFunction(() => log.results[0]?.end === 'summit', null, { timeout: 3000 });
    check(`${title}: the result arrives`, true);
    await host.evaluate(() => net.party.leave());
    await guest.waitForFunction(() => log.closed === 'hostLeft', null, { timeout: 3000 });
    check(`${title}: the goodbye arrives before the connection closes`, true);
  };

  // ---- by room code
  {
    const { context, pages: [host, guest] } = await open();
    const code = await host.evaluate(async () => (await net.host({ mode: 'dev', name: 'Asha', climber: 'tara', routeId: 'route1' })).state.code);
    const wrong = await guest.evaluate(() => net.join('BCDFGH', { mode: 'dev', name: 'Binod', climber: 'dorje' }).catch((e) => e.code));
    check('room code: a wrong code is recognised', wrong === 'roomNotFound', wrong);
    const from = Date.now();
    const names = await guest.evaluate(async (c) => (await net.join(c, { mode: 'dev', name: 'Binod', climber: 'dorje' })).state.members.map((m) => m.name).join(), code);
    check('room code: joined', names === 'Asha,Binod', `${Date.now() - from} ms`);
    await guest.waitForFunction((r) => net.party.stats.route === r, route, { timeout: 8000 });
    await play(host, guest, 'room code');
    await context.close();
  }

  // ---- by hand
  if (noNetwork) {
    const { context, pages: [host, guest] } = await open();
    await host.evaluate(() => net.host({ mode: 'local', name: 'Asha', climber: 'tara', routeId: 'route1' }).then(() => 0));
    const invite = await host.evaluate(async () => (await net.createLocalInvite()).text);
    const said = await guest.evaluate((text) => net.joinLocal(text, { name: 'Binod', climber: 'dorje' }).then(() => 'joined', (e) => e.code), invite);
    check('local: says that there is no network to meet on', said === 'noLocalNetwork', said);
    await context.close();
  } else {
    const { context, pages: [host, guest] } = await open();
    await host.evaluate(() => net.host({ mode: 'local', name: 'Asha', climber: 'tara', routeId: 'route1' }).then(() => 0));
    const invite = await host.evaluate(async () => (window.invite = await net.createLocalInvite()).text);
    const answer = await guest.evaluate(async (text) => {
      const joining = await net.joinLocal(text, { name: 'Binod', climber: 'dorje' });
      return joining.answer;
    }, invite);
    const modules = await host.evaluate(async (t) => (await qrMatrix(t)).length - 6, invite);
    check('local: texts exchanged', invite.startsWith('SHK1') && answer.startsWith('SHK1'), `invite ${invite.length}, answer ${answer.length} characters, QR ${modules} modules`);
    const mixed = await host.evaluate((t) => invite.accept(t).catch((e) => e.code), invite);
    check('local: scanning the wrong code is recognised', mixed === 'badInvite', mixed);
    if (slow) await host.waitForTimeout(40_000);
    const from = Date.now();
    const accepted = await host.evaluate((t) => invite.accept(t).then(() => 'ok', (e) => e.code), answer);
    check('local: connected', accepted === 'ok', `${accepted}, ${Date.now() - from} ms after the scan`);
    await guest.waitForFunction(() => net.party?.state.members.length === 2, null, { timeout: 8000 });
    await play(host, guest, 'local');
    await context.close();
  }
} catch (error) {
  check(`stopped: ${error.message}`, false);
} finally {
  await browser?.close();
  server.close();
  rmSync(out, { recursive: true, force: true });
}
const bad = checks.filter((c) => !c).length;
console.log(bad === 0 ? `\nAll ${checks.length} checks passed.` : `\n${bad} of ${checks.length} checks FAILED.`);
process.exit(bad === 0 ? 0 : 1);
