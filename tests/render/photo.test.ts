import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { skyLevelAt } from '../../src/render/environment';
import { createMaterialSystem } from '../../src/render/materials';
import { BURSTS, ParticleSystem } from '../../src/render/particles';
import { PHOTO_SKIES, PHOTO_SURFACES } from '../../src/render/photoAssets';
import { photoIndex } from '../../src/render/photoTextures';
import { elevationBend, pickSky } from '../../src/render/skyPhotos';

const ASSETS = join(__dirname, '../../public/assets');

function size(directory: string): number {
  let total = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    total += entry.isDirectory() ? size(path) : statSync(path).size;
  }
  return total;
}

describe('scanned assets', () => {
  it('ships every file the manifest names, inside the size budget', () => {
    for (const { name } of PHOTO_SURFACES) for (const file of ['diff', 'nor', 'arh']) expect(existsSync(join(ASSETS, `tex/${name}_${file}.jpg`)), `${name}_${file}`).toBe(true);
    for (const { name } of PHOTO_SKIES) expect(existsSync(join(ASSETS, `sky/${name}.jpg`)), name).toBe(true);
    expect(size(ASSETS)).toBeLessThan(14 * 1024 * 1024);
  });

  it('indexes layers in manifest order', () => {
    PHOTO_SURFACES.forEach((surface, index) => expect(photoIndex(surface.name)).toBe(index));
  });
});

describe('sky choice', () => {
  it('follows the sun down and gives way to cloud', () => {
    expect(pickSky(0.7, 0, null)).toBe('day');
    expect(pickSky(0.15, 0, null)).toBe('golden');
    expect(pickSky(-0.05, 0, null)).toBe('dusk');
    expect(pickSky(-0.4, 0, null)).toBe('night');
    expect(pickSky(0.7, 0.9, 'day')).toBe('overcast');
  });

  it('does not flip back and forth at a boundary', () => {
    expect(pickSky(0.33, 0, 'day')).toBe('day');
    expect(pickSky(0.33, 0, 'golden')).toBe('golden');
    expect(pickSky(0.5, 0.4, 'overcast')).toBe('overcast');
    expect(pickSky(0.5, 0.4, 'day')).toBe('day');
  });

  it('bends the picture so its sun sits on the sun of the game', () => {
    const half = Math.PI / 2;
    const game = 0.95;
    const bend = elevationBend(0.84, game);
    expect(half * (game / half) ** bend).toBeCloseTo(0.84, 3);
    expect(elevationBend(0.84, 0.02)).toBeGreaterThanOrEqual(0.72);
    expect(elevationBend(0.05, 1.5)).toBeLessThanOrEqual(1.5);
  });

  it('gets darker with every step of the setting sun', () => {
    let last = Infinity;
    for (let e = 0.9; e > -0.4; e -= 0.05) {
      const level = skyLevelAt(e);
      expect(level).toBeLessThanOrEqual(last + 1e-9);
      expect(level).toBeGreaterThan(0);
      last = level;
    }
  });
});

describe('particles', () => {
  it('spawns every kind over water, land and unknown ground without bad numbers', () => {
    for (const ground of [0, -3, Number.NaN]) {
      const system = new ParticleSystem({ value: null as unknown as THREE.DataArrayTexture }, 512, 64, () => ground);
      for (const kind of Object.keys(BURSTS) as (keyof typeof BURSTS)[]) system.spawn(kind, new THREE.Vector3(1, 0.5, 2), { scale: 2 });
      const geometry = system.objects[0].geometry;
      for (const name of ['aStart', 'aVelocity', 'aMotion', 'aLook', 'aSway']) {
        expect(Array.from(geometry.getAttribute(name).array).every(Number.isFinite), `${name} over ${ground}`).toBe(true);
      }
      system.dispose();
    }
  });
});

describe('campfire material', () => {
  it('hides only the see-through flame cones', () => {
    const { library } = createMaterialSystem({ value: null as unknown as THREE.DataArrayTexture }, { color: { value: null }, data: { value: null } });
    expect(library.standard({ color: 0x401000, emissive: 0xff6a1a, emissiveIntensity: 2.2, roughness: 1, transparent: true, opacity: 0.78 }).visible).toBe(false);
    expect(library.standard({ color: 0xffffff, emissive: 0xffaa55, emissiveIntensity: 3 }).visible).toBe(true);
    expect(library.standard({ color: 0xffffff, transparent: true, opacity: 0.5 }).visible).toBe(true);
  });
});
