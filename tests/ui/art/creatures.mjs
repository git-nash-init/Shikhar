// Photographs the game's own creatures into src/ui/art/beast-*.webp (transparent), for the journal
// and the threat markers. Run again whenever the figures change: node tests/ui/art/creatures.mjs
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = fileURLToPath(new URL('../../../src/ui/art/', import.meta.url));
const server = await createServer({ server: { port: 5200 + Math.floor(Math.random() * 700), host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/?autostart=route1&creaturetest=alert&quality=high&god=1&debug=1&mute=1&seed=7`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 520, height: 420 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto(url);
await page.waitForFunction(() => window.__shikhar?.flow?.state === 'run' && window.__creatures, null, { timeout: 120000 });
await page.waitForTimeout(2500);
// [pose, turn, camera height share]
const KINDS = { yeti: ['alert', 0.45], bear: ['alert', 0.7], wolf: ['alert', 0.75], crawler: ['alert', 0.6], leopard: ['alert', 0.8], wraith: ['alert', 0.4], yak: ['idle', 0.8], guardian: ['alert', 0.45] };
for (const [kind, [pose, turn]] of Object.entries(KINDS)) {
  await page.evaluate(([p, t]) => window.__creatures.lineup(p, t), [pose, turn]);
  await page.waitForTimeout(900);
  const data = await page.evaluate(async (k) => {
    const c = window.__shikhar;
    const { scene, renderer, camera } = c.render;
    const V = camera.position.constructor;
    const info = c.creatures.list().find((x) => x.kind === k);
    const root = scene.getObjectByName('creatures');
    // The figure is the visible child standing closest to the creature.
    let figure = null, best = 1e9;
    for (const child of root.children) {
      if (!child.visible) continue;
      const p = new V(); child.getWorldPosition(p);
      const d = Math.hypot(p.x - info.position.x, p.z - info.position.z);
      if (d < best && !/marker/i.test(child.name)) { best = d; figure = child; }
    }
    if (!figure) return { error: 'no figure', names: root.children.map((x) => x.name + x.visible) };
    const hidden = [];
    const hide = (o) => { if (o.visible) { o.visible = false; hidden.push(o); } };
    const keep = new Set(); figure.traverse((o) => keep.add(o));
    scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && !keep.has(o)) hide(o); });
    const bg = scene.background, fog = scene.fog;
    scene.background = null; scene.fog = null;
    // Bounds from the posed bones, or the mesh when it has none.
    const cam = camera.clone(); cam.clearViewOffset?.();
    const size = { yeti: 3.1, bear: 2.6, wolf: 1.9, crawler: 1.5, leopard: 2.1, wraith: 3.0, yak: 2.9, guardian: 3.2 }[k];
    const p = info.position;
    const dir = new V(0, 0.16, -1).normalize();
    cam.fov = 24; cam.aspect = 1; cam.near = 0.1; cam.far = 60;
    const aim = new V(p.x, p.y + size * 0.42, p.z);
    cam.position.copy(aim).addScaledVector(dir, size * 3.1);
    cam.up.set(0, 1, 0); cam.lookAt(aim); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    const old = [renderer.domElement.width, renderer.domElement.height], ratio = renderer.getPixelRatio();
    const N = 640;
    renderer.setPixelRatio(1); renderer.setSize(N, N, false);
    const grab = (hex) => {
      renderer.setRenderTarget(null); renderer.setClearColor(hex, 1); renderer.autoClear = true; renderer.clear();
      renderer.render(scene, cam);
      const cv = document.createElement('canvas'); cv.width = cv.height = N;
      const g = cv.getContext('2d'); g.drawImage(renderer.domElement, 0, 0);
      return g.getImageData(0, 0, N, N);
    };
    const tone = renderer.toneMapping; renderer.toneMapping = 4; renderer.toneMappingExposure = 1.15;
    grab(0x000000);
    const a = grab(0x000000), b = grab(0xffffff);
    renderer.toneMapping = tone;
    for (const o of hidden) o.visible = true;
    scene.background = bg; scene.fog = fog;
    renderer.setPixelRatio(ratio); renderer.setSize(old[0] / ratio, old[1] / ratio, false);
    let x0 = N, y0 = N, x1 = 0, y1 = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      const alpha = 255 - Math.max(0, ((b.data[i] - a.data[i]) + (b.data[i + 1] - a.data[i + 1]) + (b.data[i + 2] - a.data[i + 2])) / 3);
      const k2 = alpha > 4 ? 255 / alpha : 0;
      for (let j = 0; j < 3; j++) a.data[i + j] = Math.min(255, a.data[i + j] * k2);
      a.data[i + 3] = alpha < 6 ? 0 : alpha;
      if (alpha > 40) { const x = (i / 4) % N, y = Math.floor(i / 4 / N); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (x1 <= x0) return { error: 'empty' };
    const src = document.createElement('canvas'); src.width = src.height = N; src.getContext('2d').putImageData(a, 0, 0);
    const w = x1 - x0 + 9, h = y1 - y0 + 9, s = Math.min(360 / w, 320 / h);
    const o = document.createElement('canvas'); o.width = Math.round(w * s); o.height = Math.round(h * s);
    const g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, x0 - 4, y0 - 4, w, h, 0, 0, o.width, o.height);
    return { url: o.toDataURL('image/webp', 0.86), w: o.width, h: o.height };
  }, kind);
  if (data.error) { console.log(kind, data); continue; }
  const bytes = Buffer.from(data.url.split(',')[1], 'base64');
  writeFileSync(`${out}beast-${kind}.webp`, bytes);
  console.log(kind, data.w, data.h, bytes.length);
}
await browser.close();
await server.close();
process.exit(0);
