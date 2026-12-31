#!/usr/bin/env node
/**
 * Checks that the built game can be shown inside another page's frame and
 * reports scrolling to that page (the portfolio "Time Machine" contract).
 *
 *   npm run build && node scripts/frame-test.mjs
 */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');

const game = await preview({ preview: { port: 5931, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
const gamePort = game.httpServer.address().port;
const headers = await fetch(`http://127.0.0.1:${gamePort}/`).then((r) => Object.fromEntries(r.headers));

// The parent page lives on another origin (different port), like the portfolio.
const parent = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><body style="margin:0"><script>
    window.messages = [];
    window.addEventListener('message', (e) => { if (e.data && e.data.type === 'time-machine:scroll') window.messages.push(e.data.dir); });
  </script><iframe id="f" src="http://127.0.0.1:${gamePort}/?mute=1" style="width:844px;height:390px;border:0"></iframe></body>`);
});
await new Promise((r) => parent.listen(0, '127.0.0.1', r));

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 450 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${parent.address().port}/`);
  const frame = page.frameLocator('#f');
  await frame.locator('[data-action="begin"]').click({ timeout: 60000, force: true });
  await page.waitForTimeout(1500);
  // The camp itself no longer scrolls vertically; the settings sheet does.
  await frame.locator('[data-action="settings"]').first().click({ timeout: 30000, force: true });
  await page.waitForTimeout(1200);
  const child = page.frames().find((f) => f.url().includes(`:${gamePort}`));
  // Scroll the first scrollable panel down in steps, then back up.
  const scrolled = await child.evaluate(async () => {
    const el = [...document.querySelectorAll('*')].find((n) => {
      const s = getComputedStyle(n);
      return (s.overflowY === 'auto' || s.overflowY === 'scroll') && n.scrollHeight > n.clientHeight + 40;
    });
    if (!el) return null;
    const step = (y) => new Promise((r) => { el.scrollTop = y; setTimeout(r, 150); });
    await step(20); await step(60); await step(120); await step(40);
    return el.className || el.tagName;
  });
  await page.waitForTimeout(300);
  const messages = await page.evaluate(() => window.messages);
  const blocking = ['x-frame-options', 'content-security-policy'].filter((h) => h in headers);
  console.log(JSON.stringify({ framed: true, scrolledElement: scrolled, messages, blockingHeaders: blocking, errors }, null, 2));
  failed = !scrolled || !messages.includes('down') || !messages.includes('up') || blocking.length > 0 || errors.length > 0;
} finally {
  await browser.close();
  parent.close();
  await new Promise((r) => game.httpServer.close(r));
}
process.exit(failed ? 1 : 0);
