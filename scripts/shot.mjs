#!/usr/bin/env node
/**
 * Starts a private dev server, opens the game in headless Chromium as a phone
 * in landscape, optionally plays inputs, and saves screenshots.
 *
 *   node scripts/shot.mjs --query "autostart=route1&seed=7&mute=1" --wait 4000 --out shots/run.png
 *   node scripts/shot.mjs --query "debug=1" --keys "w:3000,Space,j" --out shots/a.png
 *   node scripts/shot.mjs --query "autostart=route1" --eval "window.__shikhar.render.getStats()"
 *
 * Options:
 *   --query   address parameters (see src/core/debug.ts)
 *   --wait    milliseconds to wait after load before acting (default 3000)
 *   --keys    comma list of key steps: "w:2000" holds W for 2 s, "Space" taps
 *   --click   comma list of CSS selectors to tap in order (700 ms apart)
 *   --eval    JavaScript expression evaluated in the page; result is printed as JSON
 *   --out     screenshot path (default shots/shot.png)
 *   --size    viewport, default 844x390
 *   --scale   device scale factor, default 1
 *   --dist    serve the built dist/ folder instead of the dev server
 */
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Playwright is installed globally on dev machines and CI; require() finds it there.
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const query = opt('query', 'debug=1');
const wait = Number(opt('wait', '3000'));
const out = resolve(opt('out', 'shots/shot.png'));
const [width, height] = opt('size', '844x390').split('x').map(Number);
const scale = Number(opt('scale', '1'));
const port = 5200 + Math.floor(Math.random() * 700);

const server = flag('dist')
  ? await preview({ preview: { port, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' })
  : await createServer({ server: { port, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
if (!flag('dist')) await server.listen();
const address = server.httpServer.address();
const url = `http://127.0.0.1:${address.port}/?${query}`;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let exitCode = 0;
try {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(wait);

  for (const selector of (opt('click', '') || '').split(',').filter(Boolean)) {
    // Buttons that animate never count as "stable", so skip that wait.
    await page.locator(selector).first().tap({ timeout: 15000, force: true });
    await page.waitForTimeout(700);
  }
  for (const step of (opt('keys', '') || '').split(',').filter(Boolean)) {
    const [key, hold] = step.split(':');
    const name = key.length === 1 ? key.toLowerCase() : key;
    if (hold) {
      await page.keyboard.down(name);
      await page.waitForTimeout(Number(hold));
      await page.keyboard.up(name);
    } else {
      await page.keyboard.press(name);
      await page.waitForTimeout(250);
    }
  }
  const expression = opt('eval', '');
  if (expression) {
    const value = await page.evaluate(`(async () => (${expression}))()`);
    console.log('eval:', JSON.stringify(value));
  }
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log('saved', out);
  if (problems.length) {
    exitCode = 1;
    console.log(`PAGE PROBLEMS (${problems.length}):\n` + problems.slice(0, 20).join('\n'));
  } else {
    console.log('no console errors');
  }
} finally {
  await browser.close();
  await (server.close ? server.close() : server.httpServer.close());
}
process.exit(exitCode);
