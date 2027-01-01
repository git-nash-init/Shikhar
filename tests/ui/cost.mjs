// What the interface costs, measured without the 3D picture (which this machine draws in software):
//   node tests/ui/cost.mjs [scenes] [throttle] [seconds]
// The WebGL draw is skipped, so frames arrive at the cap and everything timed is the page's own work.
// Prints, per scene: ui.update per frame, style and layout time per second, composited layers,
// and the animations that are running.
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const scenes = (process.argv[2] ?? 'camp,walk,fight,party').split(',');
const throttle = Number(process.argv[3] ?? 4);
const seconds = Number(process.argv[4] ?? 8);
const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const QUERY = {
  menu: '',
  camp: '&scene=camp',
  walk: '&autostart=route1&god=1',
  fight: '&autostart=route1&god=1&creaturetest=wolf,wolf,bear&creatureattack=1',
  party: '&autostart=route1&god=1&creaturetest=wolf,wolf,bear&creatureattack=1',
  boss: '&autostart=route1&god=1&creaturetest=yeti&creatureattack=1',
};
for (const scene of scenes) {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7${QUERY[scene]}`);
  await page.waitForFunction((s) => window.__shikhar?.flow?.state === s, { menu: 'menu', camp: 'camp' }[scene] ?? 'run');
  await page.waitForTimeout(2500);
  const cdp = await context.newCDPSession(page);
  let layers = [];
  cdp.on('LayerTree.layerTreeDidChange', (e) => { if (e.layers) layers = e.layers; });
  await cdp.send('DOM.enable');
  await cdp.send('LayerTree.enable');
  await cdp.send('Performance.enable');
  await page.evaluate((walk) => {
    const c = window.__shikhar;
    c.save.data.tutorialDone = true;
    c.render.render = () => {};
    window.__ui = { ms: 0, n: 0, worst: 0 };
    const update = c.ui.update.bind(c.ui);
    c.ui.update = (dt) => {
      const t = performance.now();
      update(dt);
      const d = performance.now() - t;
      window.__ui.ms += d; window.__ui.n++;
      if (d > window.__ui.worst) window.__ui.worst = d;
    };
    if (!walk) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    let t = 0;
    setInterval(() => { t += 0.1; c.input.addLook(Math.sin(t) * 6, 0); }, 33);
  }, !['camp', 'menu'].includes(scene));
  // The fight again with three made-up teammates whose health, distance and being helped up change
  // all the time. The rest of the game stays alone: they exist only while the interface is updated.
  if (scene === 'party') {
    await page.evaluate(() => void window.__shikhar.openNet());
    await page.waitForFunction(() => window.__shikharParty);
    await page.evaluate(() => {
      const c = window.__shikhar;
      const heroes = [1, 2, 3].map((slot) => ({ slot, x: 0, z: 0, health: 1, down: slot === 2, fresh: true, reviveProgress: 0 }));
      const nobody = () => () => {};
      const members = [0, 1, 2, 3].map((slot) => ({ slot, name: `Player ${slot}`, climber: 'tara', ready: true, connected: true, loaded: true, host: slot === 0 }));
      const party = { state: { phase: 'run', mode: 'local', code: '', self: 0, isHost: true, partySize: 4, members, secondsLeft: 0, setup: { routeId: 'route1' } }, heroes, ownRevive: 0, leave() {}, onEvent: nobody, onChange: nobody, onNotice: nobody, onClosed: nobody };
      const coop = { host: true, self: 0, live: true, party, heroes: [], ping() {}, emote() {} };
      window.__shikharParty.follow(party);
      c.coop = coop;
      window.__shikharParty.hud.show(true);
      c.coop = null;
      const update = c.ui.update;
      let t = 0;
      c.ui.update = (dt) => {
        t += dt;
        for (const v of heroes) {
          v.x = c.player.position.x + 9 + 5 * Math.sin(t + v.slot);
          v.z = c.player.position.z;
          v.health = 0.5 + 0.5 * Math.sin(t * 2 + v.slot);
          v.reviveProgress = (t / 3) % 1;
        }
        c.coop = coop;
        update(dt);
        c.coop = null;
      };
    });
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.waitForTimeout(1500);
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  await page.evaluate(() => { window.__ui.ms = 0; window.__ui.n = 0; window.__ui.worst = 0; });
  const a = await metrics();
  const t0 = Date.now();
  await page.waitForTimeout(seconds * 1000);
  const b = await metrics();
  const wall = (Date.now() - t0) / 1000;
  const ui = await page.evaluate(() => window.__ui);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const anims = await page.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running').map((x) => {
    const el = x.effect.target;
    const t = x.effect.getComputedTiming();
    return `${x.animationName ?? x.transitionProperty ?? 'script'}@${el.className?.baseVal ?? el.className}${x.effect.pseudoElement ?? ''}${t.iterations === Infinity ? ' (endless)' : ''}`;
  }));
  const per = (k) => (((b[k] - a[k]) * 1000) / wall).toFixed(1);
  const drawn = layers.filter((l) => l.drawsContent);
  const area = drawn.reduce((s, l) => s + (l.width * l.height) / (844 * 390), 0);
  console.log(`\n== ${scene} (CPU ${throttle}x slower, ${(ui.n / wall).toFixed(0)} frames/s)`);
  console.log(`ui.update   ${(ui.ms / Math.max(1, ui.n)).toFixed(3)} ms per frame, worst ${ui.worst.toFixed(1)}`);
  console.log(`style       ${per('RecalcStyleDuration')} ms/s (${((b.RecalcStyleCount - a.RecalcStyleCount) / wall).toFixed(1)}/s)   layout ${per('LayoutDuration')} ms/s (${((b.LayoutCount - a.LayoutCount) / wall).toFixed(1)}/s)`);
  console.log(`layers      ${drawn.length} drawing, ${area.toFixed(1)} screens of texture`);
  if (process.env.LAYERS) for (const l of drawn) {
    const why = await cdp.send('LayerTree.compositingReasons', { layerId: l.layerId }).catch(() => ({ compositingReasonIds: [] }));
    let name = '';
    if (l.backendNodeId) name = await cdp.send('DOM.describeNode', { backendNodeId: l.backendNodeId }).then((r) => `${r.node.nodeName.toLowerCase()} ${(r.node.attributes ?? []).join(' ').slice(0, 60)}`).catch(() => '');
    console.log(`   ${Math.round(l.width)}x${Math.round(l.height)} painted ${l.paintCount}  ${name}  [${why.compositingReasonIds.join(', ')}]`);
  }
  console.log(`animations  ${anims.length}${anims.length ? `: ${anims.join('; ')}` : ''}`);
  await context.close();
}
await browser.close();
await server.close();
process.exit(0);
