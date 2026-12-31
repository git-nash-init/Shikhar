// Text contrast with the scene replaced by a flat colour (white is worse than any snow):
//   node tests/ui/contrast.mjs [size] [glass|frosted] [backdrop]
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const [width, height] = (process.argv[2] ?? '800x360').split('x').map(Number);
const look = process.argv[3] ?? 'glass';
const backdrop = process.argv[4] ?? '#ffffff';
const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?debug=1&mute=1&quality=low&seed=7`);
await page.waitForFunction(() => window.__shikhar?.flow?.state === 'menu', null, { timeout: 60000 });
const fake = (js) => page.evaluate(`(() => { const c = window.__shikhar; ${js} })()`);
if (look === 'glass') await fake(`Object.defineProperty(c.render, 'tier', { get: () => 'medium' }); c.events.emit('settings:changed', {});`);
await fake(`const d = c.save.data; d.stones = 140; d.tutorialDone = true; d.upgrades = { vitality: 5 }; d.bestiary = ['wolf']; d.journal = [c.content.getJournalPages()[0].id]; c.events.emit('meta:changed', {});`);
await page.addStyleTag({ content: `#game { visibility: hidden } body { background: ${backdrop} !important } .probe * { -webkit-text-fill-color: transparent !important } .sk * { animation: none !important; transition: none !important }` });
const tap = async (a) => { await page.locator(`[data-action="${a}"]`).last().evaluate((el) => el.click()); await page.waitForTimeout(400); };
const state = (s) => page.waitForFunction((v) => window.__shikhar.flow.state === v, s, { timeout: 60000 });

let failures = 0;
const measure = async (name) => {
  await page.evaluate(() => document.querySelector('.sk').classList.add('probe'));
  await page.waitForTimeout(150);
  const shot = (await page.screenshot()).toString('base64');
  await page.evaluate(() => document.querySelector('.sk').classList.remove('probe'));
  const rows = await page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const g = canvas.getContext('2d'); g.drawImage(image, 0, 0);
    const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
    const layer = document.querySelector('.sk-modal:last-child') ?? document.querySelector('.sk');
    const out = [];
    for (const el of layer.querySelectorAll('*')) {
      if (el.closest('svg, .sk-sr') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (!node) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      // The middle of the line, where the letters are: the corners of a pill are not behind them.
      const cx = Math.max(0, Math.round(r.left)), cy = Math.max(0, Math.round(r.top + r.height * 0.22));
      const w = Math.min(image.width - cx, Math.round(r.width)), hh = Math.min(image.height - cy, Math.round(r.height * 0.56));
      if (w < 3 || hh < 3) continue;
      const line = el.getBoundingClientRect();
      if (r.height > line.height * 1.3 + 6) continue; // clamped: part of it is not drawn
      const clip = el.closest('.sk-scroll')?.getBoundingClientRect();
      if (clip && (r.bottom > clip.bottom + 2 || r.top < clip.top - 2 || r.right > clip.right || r.left < clip.left)) continue;
      const px = g.getImageData(cx, cy, w, hh).data;
      const lums = []; for (let i = 0; i < px.length; i += 16) lums.push(lum(px[i], px[i + 1], px[i + 2]));
      lums.sort((a, b) => a - b);
      const [cr, cg, cb, ca = 1] = getComputedStyle(el).color.match(/[\d.]+/g).map(Number);
      const text = lum(cr, cg, cb);
      const ratio = (l) => (Math.max(text, l) + 0.05) / (Math.min(text, l) + 0.05);
      // The 95th percentile of the unfavourable side: a stray edge pixel is not a background.
      const worst = Math.min(ratio(lums[Math.floor(lums.length * 0.95)]), ratio(lums[Math.floor(lums.length * 0.05)]));
      out.push({ worst, off: el.closest('button')?.disabled === true, text: node.textContent.trim().slice(0, 28), cls: `${el.tagName.toLowerCase()}.${el.className}`, size: getComputedStyle(el).fontSize, ca });
    }
    return out.sort((a, b) => a.worst - b.worst);
  }, shot);
  const live = rows.filter((r) => !r.off);
  const low = live.filter((r) => r.worst < 4.5);
  failures += low.length;
  console.log(`${name.padEnd(12)} worst ${live[0]?.worst.toFixed(1)}  of ${live.length} texts${low.map((r) => `\n    ${r.worst.toFixed(2)} ${r.size} ${r.cls} "${r.text}"`).join('')}`);
};
await measure('title');
await tap('begin'); await state('camp'); await page.waitForTimeout(700);
await measure('expedition');
for (const tab of ['climbers', 'gear', 'journal']) { await tap(`tab-${tab}`); await measure(tab); }
await tap('journal-creatures'); await measure('creatures');
await tap('settings'); await measure('settings'); await tap('close');
await tap('remove-ads'); await measure('remove-ads'); await tap('close');
await tap('tab-expedition'); await tap('set-out'); await state('run'); await page.waitForTimeout(700);
await fake(`c.events.emit('ui:toast', { key: 'ui.reset.done' });`);
await page.waitForTimeout(200);
await measure('hud');
await tap('pause'); await measure('pause'); await tap('resume');
await fake(`c.gameplay.damagePlayer(9999, 'wolf');`); await state('runOver'); await page.waitForTimeout(500);
await measure('revive');
await tap('revive-decline'); await page.waitForFunction(() => window.__shikhar.flow.runOverPhase === 'results', null, { timeout: 20000 }); await page.waitForTimeout(1500);
await measure('results');
await browser.close(); await server.close();
console.log(failures ? `${failures} below 4.5:1` : 'every text at least 4.5:1');
process.exit(failures ? 1 : 0);
