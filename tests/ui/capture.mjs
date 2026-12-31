// Screenshot every UI screen: node tests/ui/capture.mjs [sizes] [langs] [only]
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const sizes = (process.argv[2] ?? '844x390,640x360').split(',');
const langs = (process.argv[3] ?? 'en,hi').split(',');
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
const port = 5200 + Math.floor(Math.random() * 700);
const server = await createServer({ server: { port, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7`;
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
mkdirSync('shots', { recursive: true });
const problems = [];

/** Fills the gaps the placeholder modules leave, so every screen has content. */
const STUB = `(() => {
  const c = window.__shikhar;
  c.save.data.stones = 450; c.save.data.tutorialDone = true;
  c.save.data.journal = ['j1', 'j3']; c.save.data.bestiary = ['wolf', 'bear', 'yeti'];
  c.gameplay.meta.listUpgrades = () => ['coat','lungs','vitality','axe','flarePouch','flask'].map((id, i) => ({
    id, nameKey: 'upgrade.' + id + '.name', descKey: 'upgrade.' + id + '.desc', level: i % 4, maxLevel: 3, cost: i % 4 === 3 ? null : 150 + i * 120 }));
  c.content.getJournalPages = () => [1,2,3,4,5,6,7,8].map((n) => ({ id: 'j' + n, routeId: 'route1', titleKey: 'journal.j' + n + '.title', bodyKey: 'journal.j' + n + '.body' }));
  c.content.getNpcLines = (id) => ['npc.' + id + '.line1'];
  c.i18n.register('en', { 'npc.pema.line1': 'Drink something hot before you go, child. The pass does not forgive an empty stomach.', 'npc.tenzin.line1': 'Every page they left behind is a footprint.', 'npc.sheru.line1': 'Sheru wags and noses at your pack.',
    'char.tara.bio': 'A mountaineer from the foothills who has walked these trails since childhood.', 'char.tara.perk': 'Balanced in everything.',
    'journal.j1.title': 'The first camp', 'journal.j1.body': 'We left at dawn. Twelve of us, and the dog.', 'journal.j3.title': 'Lights on the ice', 'upgrade.coat.name': 'Warmer coat', 'upgrade.coat.desc': 'Lose warmth more slowly in wind and snow.',
    'route.route1.desc': 'River meadows, pine forest, then the first ice. A good place to learn the mountain.' });
  c.i18n.register('hi', { 'npc.pema.line1': 'जाने से पहले कुछ गरम पी लो, बच्चे। दर्रा खाली पेट वालों को माफ़ नहीं करता।', 'npc.tenzin.line1': 'उनका छोड़ा हर पन्ना एक पदचिह्न है।', 'npc.sheru.line1': 'शेरू पूँछ हिलाता है।',
    'char.tara.name': 'तारा', 'char.tara.bio': 'तलहटी की पर्वतारोही, जो बचपन से इन रास्तों पर चली है।', 'char.tara.perk': 'हर चीज़ में संतुलित।',
    'route.route1.name': 'निचली घाटी', 'route.route1.desc': 'नदी के मैदान, देवदार का जंगल, फिर पहली बर्फ़। पहाड़ सीखने की अच्छी जगह।' });
  c.events.emit('meta:changed', {});
})()`;

for (const size of sizes) {
  for (const lang of langs) {
    const [width, height] = size.split('x').map(Number);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__shikhar?.flow?.state === 'menu', null, { timeout: 60000 });
    const run = (js) => page.evaluate(js);
    const pause = (ms = 600) => page.waitForTimeout(ms);
    const tap = async (action) => {
      await page.locator(`[data-action="${action}"]`).last().tap({ timeout: 8000 });
      await pause(450);
    };
    const shot = async (name) => {
      if (only && !only.test(name)) return;
      await pause(350);
      await page.screenshot({ path: `shots/ui-${name}-${size}-${lang}.png` });
    };
    const state = (s) => page.waitForFunction((v) => window.__shikhar.flow.state === v, s, { timeout: 60000 });
    const fake = (js) => run(`(() => { const c = window.__shikhar; ${js} })()`);

    await fake(`c.save.data.settings.language='${lang}'; c.events.emit('settings:changed', {});`);
    await run(STUB);
    await shot('title');
    await tap('begin');
    await state('camp');
    await shot('camp-expedition');
    await tap('route-route2');
    await shot('camp-locked');
    await tap('tab-climbers');
    await shot('camp-climbers');
    await tap('climber-dorje');
    await shot('camp-climbers-unlock');
    await tap('tab-gear');
    await shot('camp-gear');
    await tap('tab-journal');
    await shot('camp-journal');
    await tap('journal-creatures');
    await shot('camp-creatures');
    await tap('journal-pages');
    await tap('page-j1');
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

    // Loading screen (the placeholder world builds too fast to catch it).
    await fake(`c.flow.state='boot'; c.events.emit('state:changed', {from:'camp', to:'boot'});`);
    await shot('loading');
    await fake(`c.flow.state='camp'; c.events.emit('state:changed', {from:'boot', to:'camp'});`);

    await tap('set-out');
    await state('run');
    await pause(900);
    await shot('hud');
    await fake(`const p=c.player.position; c.vitals.health=18; c.vitals.warmth=12; c.vitals.stamina=55; c.gameplay.run.lanternOn=true; c.gameplay.run.stones=37;
      const at=p.clone(); at.x+=25; at.z+=4; c.creatures.spawn('wolf', at); const b=p.clone(); b.z+=20; const y=c.creatures.spawn('yeti', b, {boss:true});
      c.events.emit('hazard:triggered', {kind:'rockfall', position:p.clone()}); c.events.emit('ui:toast', {key:'ui.reset.done'});`);
    await pause(700);
    await fake(`c.events.emit('player:damaged', {amount:8, source:'wolf', healthAfter:18, from:c.player.position.clone().add({x:-6,y:0,z:0})});`);
    await shot('hud-danger');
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
    await fake(`c.creatures.clear(); c.vitals.health=c.vitals.maxHealth; c.vitals.warmth=100; c.gameplay.damagePlayer(9999, 'wolf');`);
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
    await fake(`c.gameplay.run.journalPages.push('j1'); c.gameplay.run.relics=2; c.gameplay.run.kills=7; c.gameplay.run.stones=140; c.player.position.z = c.gameplay.run.plan.length - 4;`);
    await state('runOver');
    await pause(900);
    await shot('results-summit');
    await tap('to-camp');
    await state('camp');
    await context.close();
    console.log('done', size, lang);
  }
}
await browser.close();
await server.close();
console.log(problems.length ? `PROBLEMS:\n${[...new Set(problems)].slice(0, 15).join('\n')}` : 'no console errors');
process.exit(0);
