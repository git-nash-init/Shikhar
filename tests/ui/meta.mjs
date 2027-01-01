// Screenshots of everything the meta layer shows, with the checks of capture.mjs in short:
//   node tests/ui/meta.mjs [hud,results,camp] [sizes] [langs] [name pattern]
// The player in them is some way into the game; the run that ends is a real one, played by events.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');

const parts = (process.argv[2] || 'hud,results,camp').split(',');
const sizes = (process.argv[3] || '844x390').split(',');
const langs = (process.argv[4] || 'en').split(',');
const only = process.argv[5] ? new RegExp(process.argv[5]) : null;
const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
mkdirSync('shots', { recursive: true });
const problems = [];

const SAVE = `(() => {
  const c = window.__shikhar, d = c.save.data;
  const p = c.progress.today(), day = Math.round(Date.parse(p) / 864e5);
  d.stones = 2450; d.tutorialDone = true; d.summitedRoutes = ['route1', 'route2'];
  d.upgrades = { warmCoat: 2, ironLungs: 1, vitality: 5, flarePouch: 1 };
  d.unlockedCharacters = ['tara', 'dorje'];
  const pages = c.content.getJournalPages().map((q) => q.id);
  d.journal = pages.slice(0, 6); d.bestiary = ['wolf', 'yak', 'bear', 'yeti', 'leopard', 'crawler', 'wraith'];
  d.modules.meta = { version: 1, runs: 14, xp: 21500, lastPlayed: day - 1,
    streak: { count: 4, best: 6, rest: 1, last: day - 1 },
    relics: ['yakBell', 'woodFlute'], equipped: {}, life: { runs: 14, distance: 9800, kills: 31, summits: 3, nearMisses: 44, stones: 820 } };
  c.progress.camp(p);
})()`;

/** Text too small, cut or outside, raw keys, buttons too small. */
const AUDIT = () => {
  const bad = [];
  const layer = document.querySelector('.sk-modal:last-child') ?? document.querySelector('.sk');
  for (const el of layer.querySelectorAll('*')) {
    if (el.closest('svg') || el.closest('.sk-sr')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    const who = el.dataset?.action ? `[${el.dataset.action}]` : `${el.tagName.toLowerCase()}.${el.className}`;
    const scroller = el.closest('.sk-scroll, .sk-slides');
    if (own) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 13) bad.push(`small text ${size}px ${who} "${own.slice(0, 24)}"`);
      if (/\b(ui|route|char|npc|meta|creature|upgrade|journal|perk|set|cos|medal)\.[a-z]/i.test(own)) bad.push(`raw key ${who} "${own}"`);
      if (getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) bad.push(`cut text ${who} "${own.slice(0, 30)}"`);
      if (!scroller && (r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight + 0.5)) bad.push(`outside ${who} "${own.slice(0, 24)}"`);
      const btn = el.closest('.sk-btn');
      if (btn && r.right > btn.getBoundingClientRect().right + 1) bad.push(`spills ${who} "${own}"`);
    }
    if (el.tagName === 'BUTTON' && !el.disabled && !el.matches('.sk-slider-arrow') && (el.offsetWidth < 44 || el.offsetHeight < 44)) bad.push(`target ${el.offsetWidth}x${el.offsetHeight} ${who}`);
  }
  for (const el of layer.querySelectorAll('.sk-glass')) if (el.scrollHeight > el.clientHeight + 2 && el.checkVisibility()) bad.push(`overflows ${el.className} by ${el.scrollHeight - el.clientHeight}`);
  return bad;
};

try {
  for (const size of sizes) for (const lang of langs) {
    const [width, height] = size.split('x').map(Number);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 1200 });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(url);
    const state = (s) => page.waitForFunction((v) => window.__shikhar?.flow?.state === v, s, { timeout: 300000 });
    const run = (js) => page.evaluate(`(async () => { const c = window.__shikhar; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); ${js} })()`);
    const shot = async (name, freeze = 0) => {
      if (freeze) await run(`for (const a of document.getAnimations()) { if (a.effect.target.closest('.sk-pops, .sk-near, .sk-flow')) { a.pause(); a.currentTime = ${freeze}; } }`);
      if (!only || only.test(name)) {
        for (const line of await page.evaluate(AUDIT)) problems.push(`${name} ${size} ${lang}: ${line}`);
        await page.screenshot({ path: `shots/meta-${name}-${size}-${lang}.png` });
      }
      if (freeze) await run(`for (const a of document.getAnimations()) if (a.playState === 'paused') a.play();`);
    };
    const tap = async (action) => {
      await page.locator(`[data-action="${action}"]`).last().tap({ timeout: 60000, force: true });
      await page.waitForTimeout(900);
    };
    await state('menu');
    await run(`c.save.data.settings.language='${lang}'; c.events.emit('settings:changed', {});`);
    await page.evaluate(SAVE);

    const collect = `const at = c.player.position; const take = (kind, amount = 1) => c.events.emit('item:collected', { kind, amount, position: at });`;
    if (parts.includes('hud') || parts.includes('results')) {
      await run(`void c.flow.startRun('route1', { seed: 7 });`);
      await state('run');
    }
    if (parts.includes('hud')) {
      await page.waitForTimeout(3200);
      await shot('hud-start');
      await run(`${collect} for (let i = 0; i < 7; i++) { take('stone'); await wait(150); } c.events.emit('thrill:nearMiss', { source: 'wolf' }); take('relic'); await wait(60);`);
      await shot('hud-chain', 300);
      await run(`${collect} for (let k = 0; k < 9; k++) { take('journalPage'); take('stone', 2); c.events.emit('thrill:nearMiss', { source: 'wolf' }); await wait(420); } await wait(250);`);
      await shot('hud-fever', 300);
      await run(`c.flow.pause();`);
      await page.waitForTimeout(900);
      await shot('hud-pause');
      await run(`c.flow.resume();`);
      await page.waitForTimeout(400);
    }
    if (parts.includes('results')) {
      // Past the last stage, then over: everything in the report is earned through the same events as in play.
      await run(`${collect} for (let i = 0; i < 26; i++) take('stone', 2); take('relic'); take('relic'); take('relic');
        for (let i = 0; i < 8; i++) c.events.emit('thrill:nearMiss', { source: 'wolf' });
        for (const kind of ['wolf', 'wolf', 'bear', 'yeti']) c.events.emit('creature:died', { kind, position: at });
        c.gameplay.run.distance = c.gameplay.run.plan.length * (${process.env.END === 'died'} ? 0.62 : 1);
        c.events.emit(${process.env.END === 'died'} ? 'player:died' : 'run:summit', ${process.env.END === 'died'} ? { cause: 'wolf' } : {});`);
      if (process.env.END === 'died') {
        await page.waitForFunction(() => window.__shikhar.flow.runOverPhase !== 'none', null, { timeout: 120000 });
        await run(`if (c.flow.runOverPhase === 'reviveOffer') void c.flow.declineRevive();`);
      }
      await page.waitForFunction(() => window.__shikhar.flow.runOverPhase === 'results', null, { timeout: 120000 });
      const began = Date.now();
      for (const [name, at] of [['1-score', 900], ['2-grade', 2100], ['3-medals', 2700], ['4-chest', 4000], ['5-rank', 5100], ['6-missions', 7900]]) {
        await page.waitForTimeout(Math.max(0, at - (Date.now() - began)));
        await shot(`results-${name}`);
      }
      await page.waitForSelector('.sk-outcome.is-over', { timeout: 60000 });
      await page.waitForTimeout(400);
      await shot('results-7-end');
      console.log(JSON.stringify(await run(`const r = c.progress.report; return { score: r.score, grade: r.grade, medals: r.medals.map((m) => m.id), stones: r.stones, rankUps: r.rankUps.length, missions: r.missions.map((m) => m.before + '>' + m.progress + '/' + m.target), chest: r.chest?.tier, near: r.nearMisses };`)));
      await run(`await c.flow.toCamp();`);
    }
    if (parts.includes('camp')) {
      if (!parts.includes('results')) await run(`await c.flow.toCamp();`);
      await state('camp');
      await page.waitForTimeout(1200);
      await shot('camp-expedition');
      await tap('route-route1');
      await shot('camp-preview');
      await tap('close');
      await tap('tab-goals');
      await shot('camp-goals');
      for (const view of ['streak', 'feats', 'sets']) {
        await tap(`goals-${view}`);
        await shot(`camp-goals-${view}`);
      }
      await tap('rank');
      await shot('camp-rank');
      await tap('close');
      await tap('tab-climbers');
      await tap('wardrobe');
      await shot('camp-wardrobe');
      await tap('slot-pack');
      await tap('wear-pack.rust');
      await page.waitForTimeout(2500);
      await shot('camp-wardrobe-pack');
      await run(`c.save.data.modules.meta.xp = 400000; c.events.emit('meta:changed', {});`);
      await run(`c.progress.camp(c.progress.today()); for (const [s, p] of [['jacket', 'jacket.glacier'], ['hat', 'hat.woolRed']]) c.progress.equip(s, p); c.events.emit('meta:changed', {});`);
      await page.waitForTimeout(4000);
      await shot('camp-wardrobe-dressed');
      await tap('wardrobe-close');
      await shot('camp-climbers');
      await tap('tab-gear');
      await shot('camp-gear');
      await tap('tab-journal');
      await shot('camp-journal');
    }
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(problems.length ? `PROBLEMS (${problems.length}):\n${[...new Set(problems)].join('\n')}` : 'no problems');
process.exit(problems.length ? 1 : 0);
