// Paints src/ui/art/*.webp: node tests/ui/art/routes.mjs [names] [scale]
//   node tests/ui/art/routes.mjs [names] wide   the 3:2 pictures of the route gallery: the same
//   places with more sky and ground, at 1536x1024 (preview) and 960x640 (card).
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = fileURLToPath(new URL('.', import.meta.url));
const only = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].split(',') : null;
const wide = process.argv[3] === 'wide';
const k = wide ? 1 : Number(process.argv[3] ?? 1);
const base = { seed: 1, height: 1, fov: 0.62, camY: 0.9, pitch: -0.12, yaw: 0, cloud: 0.6, night: 0, rough: 1, water: -9, snow: 0.4, fogK: 0.018, kind: 0, at: [0, 0, 3], man: [0, 0, 0, 0], treeH: 0.6, treeCell: 0.5, treeN: 0, treeTop: 2.5 };
const ART = {
  route1: { ...base, seed: 2.1, sun: [0.55, 0.3, 0.75], cSun: [1.35, 0.92, 0.5], cSky: [0.2, 0.4, 0.7], cHor: [0.8, 0.73, 0.64], cFog: [0.62, 0.68, 0.74], cLow: [0.2, 0.3, 0.08], snow: 0.5, water: -1.05, fogK: 0.0065, camY: 0.95, pitch: -0.07, height: 1.15, treeN: 0.85, treeH: 0.62, treeCell: 0.42, treeTop: 1.6,
    fore: [['blur', 5], ['flags', -0.06, 0.02, 1.06, -0.02, 0.1, 15, 0.1, 1.6], ['blur', 0], ['vig', 0.4]] },
  route2: { ...base, seed: 4.6, sun: [-0.62, 0.4, 0.5], cSun: [1.0, 0.86, 0.62], cSky: [0.3, 0.42, 0.5], cHor: [0.72, 0.76, 0.74], cFog: [0.56, 0.65, 0.67], cLow: [0.13, 0.17, 0.06], man: [-2.25, 0.21, 0.62, 0.62], snow: 0.24, fogK: 0.017, camY: 0.75, pitch: 0.02, cloud: 0.9, kind: 1, at: [-2.2, -0.1, 0.2], treeN: 0.95, treeH: 2.5, treeCell: 0.95, treeTop: 9,
    fore: [['vig', 0.42]] },
  route3: { ...base, seed: 7.4, sun: [0.72, 0.2, 0.42], cSun: [1.6, 0.82, 0.4], cSky: [0.22, 0.32, 0.6], cHor: [0.95, 0.68, 0.48], cFog: [0.66, 0.52, 0.5], cLow: [0.32, 0.22, 0.08], snow: 0.62, fogK: 0.011, camY: 0.8, pitch: 0.02, height: 1.7, cloud: 0.7, kind: 3, at: [3.1, 0, 0.6], man: [1.95, 0, 0.3, 0.55],
    fore: [['flags', 0.614, 0.2, -0.05, 0.1, 0.13, 22, 0.065, 1.1], ['flags', 0.614, 0.2, 1.06, 0.14, 0.09, 13, 0.07, 1.1], ['blur', 7], ['flags', -0.05, 0.62, 0.36, 1.06, 0.03, 6, 0.17, 2], ['blur', 0], ['vig', 0.32]] },
  route4: { ...base, seed: 11.3, sun: [-0.6, 0.42, 0.3], cSun: [0.72, 0.8, 0.95], cSky: [0.24, 0.35, 0.52], cHor: [0.5, 0.61, 0.74], cFog: [0.46, 0.57, 0.7], cLow: [0.2, 0.24, 0.28], snow: 0.72, fogK: 0.03, camY: 0.7, pitch: 0.1, height: 1.9, cloud: 1, rough: 0.8, kind: 2, at: [-2.1, -0.1, -0.4], man: [-2.2, 0.68, 0.42, 0.62],
    fore: [['blur', 1.2], ['snow', 700, 2.75, 9, 0.6], ['blur', 5], ['snow', 60, 2.75, 40, 0.55], ['blur', 0], ['mist', 0.98, 0.1, '#d5e2ee', '55'], ['vig', 0.4]] },
  route5: { ...base, seed: 3.3, sun: [0.3, 0.36, 0.86], cSun: [0.55, 0.68, 1.0], cSky: [0.035, 0.065, 0.16], cHor: [0.16, 0.23, 0.42], cFog: [0.12, 0.18, 0.34], cLow: [0.1, 0.12, 0.16], snow: 0.9, fogK: 0.014, camY: 0.75, pitch: 0.02, height: 1.9, cloud: 0.25, night: 1, kind: 3, at: [0.95, 0, 0.9], man: [-0.6, 0, 0.7, 0.62],
    fore: [['glow', 0.475, 0.745, 0.3, '#ff9a3c'], ['flags', 0.623, 0.21, 1.06, 0.3, 0.12, 13, 0.06, 1], ['blur', 1.5], ['snow', 240, 2.4, 4, 0.5], ['blur', 0], ['vig', 0.45]] },
  camp: { ...base, seed: 9.2, sun: [-0.45, 0.13, 0.9], cSun: [1.05, 0.52, 0.3], cSky: [0.14, 0.18, 0.4], cHor: [0.86, 0.46, 0.38], cFog: [0.4, 0.3, 0.4], cLow: [0.18, 0.18, 0.1], snow: 0.55, fogK: 0.015, camY: 1.25, pitch: -0.12, height: 1.4, cloud: 0.8, water: -1.2, kind: 4, at: [3.3, 0, 0.9], treeN: 0.8, treeH: 1.5, treeCell: 0.8, treeTop: 3,
    fore: [['blur', 5], ['flags', -0.06, 0.06, 1.06, 0.02, 0.15, 14, 0.12, 1.6], ['blur', 0], ['vig', 0.4]] },
};
/** What the taller frame needs: a wider lens, so that nothing falls off the sides. */
const WIDE = { fov: 0.62 * 1.36 };

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto(`file://${here}vista.html`);
for (const [name, cfg] of Object.entries(ART)) {
  if (only && !only.includes(name)) continue;
  const t = Date.now();
  if (wide) {
    if (name === 'camp') continue;
    for (const url of await page.evaluate(async ([c, w, h]) => {
      const full = await paint(c, w, h);
      const img = new Image();
      img.src = full;
      await img.decode();
      const small = document.createElement('canvas');
      small.width = 960;
      small.height = 640;
      const g = small.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, 960, 640);
      return [full, small.toDataURL('image/webp', 0.8)];
    }, [{ ...cfg, ...WIDE, ...cfg.wide }, 1536, 1024]).then((urls) => urls.map((url, i) => [url, i ? 'card' : 'wide']))) {
      const data = Buffer.from(url[0].split(',')[1], 'base64');
      writeFileSync(`${here}../../../src/ui/art/${name}-${url[1]}.webp`, data);
      console.log(name, url[1], data.length, `${((Date.now() - t) / 1000).toFixed(1)} s`);
    }
    continue;
  }
  const url = await page.evaluate(([c, w, h]) => paint(c, w, h), [cfg, Math.round(1280 * k), Math.round(592 * k)]);
  const data = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(k === 1 ? `${here}../../../src/ui/art/${name}.webp` : `${here}../../../shots/art-${name}.webp`, data);
  console.log(name, data.length, `${((Date.now() - t) / 1000).toFixed(1)} s`);
}
await browser.close();
