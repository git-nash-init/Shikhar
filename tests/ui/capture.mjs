// Screenshot and measure every UI screen:
//   node tests/ui/capture.mjs [sizes] [langs] [only] [quality] [notch px] [scale]
// Each screen is also checked for small text, small buttons, clipped text, raw i18n keys
// and anything outside the safe area.
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const sizes = (process.argv[2] ?? '844x390,640x360').split(',');
const langs = (process.argv[3] ?? 'en,hi').split(',');
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
// 'frosted' is what a phone shows; 'glass' turns the live blur on.
const look = process.argv[5] || 'frosted';
const notch = Number(process.argv[6] ?? 0);
const scale = Number(process.argv[7] ?? 1);
const port = 5200 + Math.floor(Math.random() * 700);
const server = await createServer({ server: { port, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7`;
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
mkdirSync('shots', { recursive: true });
const problems = [];

/** A player some way into the game: stones to spend, pages found, creatures met. */
const SAVE = `(() => {
  const c = window.__shikhar; const d = c.save.data;
  d.stones = 450; d.tutorialDone = true;
  d.upgrades = { warmCoat: 2, ironLungs: 1, vitality: 5, flarePouch: 1, luckyCharm: 4 };
  const pages = c.content.getJournalPages().map((p) => p.id);
  d.journal = [pages[0], pages[1], pages[4]]; d.bestiary = ['wolf', 'yak', 'bear', 'yeti'];
  c.events.emit('meta:changed', {});
})()`;

/** Runs in the page: what breaks the floor on the screen as it stands. */
const AUDIT = (inset) => {
  const bad = [];
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    return r;
  };
  const who = (el) => (el.dataset?.action ? `[${el.dataset.action}]` : `${el.tagName.toLowerCase()}.${el.className}`);
  const inScroller = (el) => el.closest('.sk-scroll, .sk-slides');
  const layer = document.querySelector('.sk-modal:last-child') ?? document.querySelector('.sk');
  for (const el of layer.querySelectorAll('*')) {
    if (el.closest('svg') || el.closest('.sk-sr') || el.closest('.sk-loading-art')) continue;
    const r = seen(el);
    if (!r) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    const style = getComputedStyle(el);
    if (own) {
      const size = parseFloat(style.fontSize);
      if (size < 13) bad.push(`small text ${size}px ${who(el)} "${own.slice(0, 24)}"`);
      if (/\b(ui|route|char|npc|biome|creature|upgrade|journal|cause|tip|hazard)\.[a-z]/i.test(own)) bad.push(`raw key ${who(el)} "${own}"`);
      if (style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) bad.push(`cut text ${who(el)} "${own.slice(0, 30)}"`);
      if (style.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 8) bad.push(`clamped ${who(el)} "${own.slice(0, 30)}"`);
      if (!inScroller(el) && (r.left < inset || r.right > innerWidth - inset || r.top < 0 || r.bottom > innerHeight)) bad.push(`outside ${who(el)} "${own.slice(0, 24)}" ${Math.round(r.left)},${Math.round(r.top)}-${Math.round(r.right)},${Math.round(r.bottom)}`);
      const box = el.closest('.sk-btn');
      if (box && !inScroller(el)) { const b = box.getBoundingClientRect(); if (r.right > b.right + 1 || r.left < b.left - 1) bad.push(`spills ${who(box)} "${own}"`); }
    }
    if (el.tagName === 'BUTTON' || el.tagName === 'INPUT') {
      // The pager's arrows reach 6 to 12 px beyond what is drawn.
      if (!el.disabled && !el.matches('.sk-slider-arrow') && (el.offsetWidth < 44 || el.offsetHeight < 44)) bad.push(`target ${el.offsetWidth}x${el.offsetHeight} ${who(el)}`);
      if (!inScroller(el) && (r.left < inset - 1 || r.right > innerWidth - inset + 1 || r.top < 0 || r.bottom > innerHeight + 1)) bad.push(`button outside ${who(el)}`);
    }
  }
  for (const slip of layer.querySelectorAll('.sk-slip span:nth-child(2)')) if (slip.scrollHeight > slip.clientHeight + 9) bad.push(`title cut "${slip.textContent}"`);
  for (const line of layer.querySelectorAll('.sk-tile-text > *')) {
    const edge = line.closest('.sk-tile').querySelector('.sk-tile-buy').getBoundingClientRect().left;
    const last = Math.max(...[line, ...line.children].map((el) => el.getBoundingClientRect().right));
    if (last > edge + 0.5 || line.scrollWidth > line.clientWidth + 1) bad.push(`tile text under its button "${line.textContent}"`);
  }
  for (const el of layer.querySelectorAll('.sk-glass')) {
    if (seen(el) && el.scrollHeight > el.clientHeight + 2) bad.push(`overflows ${who(el)} by ${el.scrollHeight - el.clientHeight}`);
  }
  return bad;
};

try {
for (const size of sizes) {
  for (const lang of langs) {
    const [width, height] = size.split('x').map(Number);
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__shikhar?.flow?.state === 'menu', null, { timeout: 300000 });
    const run = (js) => page.evaluate(js);
    const pause = (ms = 600) => page.waitForTimeout(ms);
    const tap = async (action) => {
      // A closed card is mostly hidden behind the open one: slider.mjs taps those for real.
      if (/^route-/.test(action)) await run(`document.querySelector('[data-action="${action}"]').click()`);
      else await page.locator(`[data-action="${action}"]`).last().tap({ timeout: 300000, force: true });
      await pause(450);
    };
    const shot = async (name) => {
      if (only && !only.test(name)) return;
      await pause(550);
      for (const line of await page.evaluate(AUDIT, notch)) problems.push(`${name} ${size} ${lang}: ${line}`);
      await page.screenshot({ path: `shots/ui-${name}-${size}-${lang}.png` });
    };
    const state = (s) => page.waitForFunction((v) => window.__shikhar.flow.state === v, s, { timeout: 300000 });
    const fake = (js) => run(`(() => { const c = window.__shikhar; ${js} })()`);

    await fake(`c.save.data.settings.language='${lang}'; c.events.emit('settings:changed', {});`);
    if (look === 'glass') await fake(`c.save.data.settings.glassBlur='on'; c.events.emit('settings:changed', {});`);
    if (notch) await page.addStyleTag({ content: `.sk { --sal: ${notch}px !important; --sar: ${notch}px !important; }` });
    await run(SAVE);
    await shot('title');
    await tap('begin');
    await state('camp');
    await pause(800);
    await shot('camp-expedition');
    if (process.env.PART !== 'run') {
    await tap('route-route2');
    await shot('camp-locked');
    await tap('route-route3');
    await tap('route-route3');
    await shot('camp-preview');
    await tap('close');
    await tap('tab-climbers');
    await shot('camp-climbers');
    await tap('climber-dorje');
    await shot('camp-climbers-unlock');
    await tap('tab-gear');
    await shot('camp-gear');
    await tap('tab-journal');
    await shot('camp-journal');
    await fake(`c.save.data.journal = c.content.getJournalPages().map((p) => p.id); c.events.emit('meta:changed', {});`);
    await shot('camp-journal-full');
    await run(`document.querySelector('.sk-chapters').scrollTo({ left: 9999, behavior: 'instant' })`);
    await shot('camp-journal-end');
    await tap('journal-creatures');
    await shot('camp-creatures');
    await tap('journal-pages');
    await run(`document.querySelector('.sk-slip:not(:disabled)').click()`);
    await shot('journal-reader');
    await tap('close');
    await tap('remove-ads');
    await shot('removeads');
    await tap('close');
    await tap('settings');
    await shot('settings');
    await run(`document.querySelector('.sk-settings-body').scrollTop = 9999`);
    await shot('settings-bottom');
    await tap('close');
    await tap('tab-expedition');
    await tap('route-route1');
    }
    if (process.env.PART === 'camp') { await context.close(); continue; }

    // Loading screen, held still.
    await fake(`c.flow.state='boot'; c.events.emit('state:changed', {from:'camp', to:'boot'});`);
    await shot('loading');
    await fake(`c.flow.state='camp'; c.events.emit('state:changed', {from:'boot', to:'camp'});`);

    await tap('set-out');
    await state('run');
    await pause(900);
    await shot('hud');
    await fake(`c.save.data.settings.showPerf = true; c.events.emit('settings:changed', {});`);
    await pause(4000);
    await shot('hud-readout');
    await fake(`c.save.data.settings.showPerf = false; c.events.emit('settings:changed', {});`);
    await fake(`const p=c.player.position; c.vitals.health=18; c.vitals.warmth=12; c.vitals.stamina=55; c.gameplay.run.lanternOn=true; c.gameplay.run.stones=37;
      for (const [dx, dz] of [[9, -3], [-8, 4]]) { const at=p.clone(); at.x+=dx; at.z+=dz; c.creatures.spawn('wolf', at); }
      Object.defineProperty(c.gameplay, 'interactHint', { configurable: true, get: () => 'ui.act.interact' }); const b=p.clone(); b.z+=20; const y=c.creatures.spawn('yeti', b, {boss:true});
      c.events.emit('hazard:triggered', {kind:'rockfall', position:p.clone()}); c.events.emit('ui:toast', {key:'ui.reset.done'});`);
    await pause(1500);
    // A tap ends the boss's entrance, which hides the display.
    await page.touchscreen.tap(width / 2, height / 2);
    await page.waitForFunction(() => !document.querySelector('.sk').classList.contains('is-cine'), null, { timeout: 120000 });
    await fake(`c.events.emit('player:damaged', {amount:8, source:'wolf', healthAfter:18, from:c.player.position.clone().add({x:-6,y:0,z:0})});`);
    await shot('hud-danger');
    await fake(`c.events.emit('setPiece:started', {kind:'avalancheChase'});`);
    await pause(300);
    await fake(`c.events.emit('thrill:nearMiss', {source:'wolf'});`);
    if (!only || only.test('hud-thrill')) await page.screenshot({ path: `shots/ui-hud-thrill-${size}-${lang}.png` });
    await fake(`c.events.emit('setPiece:ended', {kind:'avalancheChase', survived:true}); c.events.emit('thrill:cinematic', {kind:'bossIntro', seconds:9, titleKey:'creature.yeti.name'});`);
    await shot('hud-cinematic');
    await page.touchscreen.tap(width / 2, height / 2);
    await tap('pause');
    await shot('pause');
    await tap('abandon');
    await shot('abandon');
    await tap('abandon-cancel');
    await tap('settings');
    await shot('settings-paused');
    await tap('close');
    await tap('resume');
    await fake(`c.save.data.tutorialDone=false;`);
    await shot('tutorial-move');
    await fake(`c.creatures.clear(); c.vitals.health=c.vitals.maxHealth; c.vitals.warmth=100;`);
    // A blow only counts once the hero can be hurt, in (slow) game time.
    await page.waitForFunction(() => { const c = window.__shikhar; if (c.flow.state === 'run' && !c.player.invulnerable) c.gameplay.damagePlayer(9999, 'wolf'); return c.flow.state === 'runOver'; }, null, { timeout: 180000, polling: 500 });
    await state('runOver');
    await pause(500);
    await shot('revive');
    await fake(`c.monetization.showRewardedRevive = async () => false;`);
    await tap('revive-accept');
    await shot('revive-failed');
    await tap('revive-decline');
    await pause(500);
    await shot('results-died');
    await fake(`c.save.data.tutorialDone=true;`);
    await tap('retry');
    await state('run');
    await fake(`c.creatures.clear(); c.gameplay.run.journalPages.push(c.content.getJournalPages()[2].id); c.gameplay.run.relics=2; c.gameplay.run.kills=7; c.gameplay.run.stones=140; c.gameplay.run.distance = c.gameplay.run.plan.length; c.events.emit('run:summit', {});`);
    await state('runOver');
    await pause(900);
    await shot('results-summit');
    await tap('to-camp');
    await state('camp');
    await context.close();
    console.log('done', size, lang);
  }
}
} catch (error) {
  problems.unshift(`STOPPED: ${error.message.split('\n')[0]}`);
}
await browser.close();
await server.close();
console.log(problems.length ? `PROBLEMS:\n${[...new Set(problems)].slice(0, 120).join('\n')}` : 'no console errors');
process.exit(0);
