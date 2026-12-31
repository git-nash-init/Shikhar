/**
 * Which sky picture is up, loading it, and cross-fading to the next one.
 *
 * Two slots: A is what is shown, B fades in over it. A slot without a picture means
 * the computed sky, which is there from the first frame and stays when a file fails.
 */
import * as THREE from 'three';
import { smoothstep } from '../core/noise';
import { PHOTO_SKIES } from './photoAssets';
import { bitmapTexture, loadBitmap } from './photoTextures';

export type SkyName = (typeof PHOTO_SKIES)[number]['name'];

const SKY = new Map(PHOTO_SKIES.map((sky) => [sky.name, sky]));
/** Seconds one sky takes to turn into the next. */
const FADE = 7;

/** Sky for a sun height (sine of the elevation) and cloud cover 0..1. `current` adds some hysteresis. */
export function pickSky(elevation: number, overcast: number, current: SkyName | null): SkyName {
  const stay = (name: SkyName) => (current === name ? 0.02 : 0);
  if (overcast > (current === 'overcast' ? 0.36 : 0.44)) return 'overcast';
  if (elevation > 0.34 - stay('day')) return 'day';
  if (elevation > 0.035 - stay('golden')) return 'golden';
  if (elevation > -0.13 - stay('dusk')) return 'dusk';
  return 'night';
}

/**
 * Exponent that bends elevations so the sun of the picture lands on the sun of the game:
 * picture = 90 deg * ( game / 90 deg ) ^ bend. Bounded, so the picture never smears at the horizon.
 */
export function elevationBend(pictureSun: number, gameSun: number): number {
  const half = Math.PI / 2;
  const a = Math.log(Math.min(0.97, Math.max(0.02, pictureSun / half)));
  const b = Math.log(Math.min(0.97, Math.max(0.02, gameSun / half)));
  return Math.min(1.5, Math.max(0.72, a / b));
}

interface Slot {
  name: SkyName | null;
  texture: THREE.IUniform<THREE.Texture | null>;
  /** x horizontal offset, y elevation bend, z brightness, w 1 when there is a picture */
  place: THREE.IUniform<THREE.Vector4>;
  tint: THREE.IUniform<THREE.Color>;
}

const slot = (): Slot => ({
  name: null,
  texture: { value: null },
  place: { value: new THREE.Vector4(0, 1, 1, 0) },
  tint: { value: new THREE.Color(1, 1, 1) },
});

export interface SkyLight {
  /** Share of the picture against the computed sky, 0..1. */
  weight: number;
  mean: [number, number, number];
  horizon: [number, number, number];
}

export interface SkyMoment {
  elevation: number;
  overcast: number;
  night: number;
  /** Average brightness the sky should have. */
  level: number;
  /** Direction to the light in the sky (sun, or moon at night). */
  sun: { x: number; y: number; z: number };
  moon: { x: number; y: number; z: number };
}

export class SkyPhotos {
  readonly a = slot();
  readonly b = slot();
  private readonly slots = [this.a, this.b];
  /** 0 shows A, 1 shows B. */
  readonly mix: THREE.IUniform<number> = { value: 0 };
  readonly light: SkyLight = { weight: 0, mean: [1, 1, 1], horizon: [1, 1, 1] };
  private readonly loaded = new Map<SkyName, THREE.Texture>();
  private readonly pending = new Set<SkyName>();
  private readonly failed = new Set<SkyName>();
  /** Counts changes of the shown picture, except those a fade already led into. */
  revision = 0;
  private fade = 0;
  private width = 0;
  private ticket = 0;
  /** Decoded and waiting for a frame of its own to be uploaded in. */
  private readonly arrived: SkyName[] = [];
  private first = true;
  private readonly from: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

  configure(width: number): void {
    if (this.width === width) return;
    this.width = width;
    this.reset();
  }

  /** Forgets every picture (tier change, context restored); they load again when needed. */
  reset(): void {
    this.ticket++;
    for (const texture of this.loaded.values()) release(texture);
    this.loaded.clear();
    this.pending.clear();
    this.arrived.length = 0;
    this.failed.clear();
    for (const s of [this.a, this.b]) {
      s.name = null;
      s.texture.value = null;
      s.place.value.w = 0;
    }
    this.fade = 0;
    this.mix.value = 0;
    this.first = true;
  }

  /** True when nothing is loading for the sky that is wanted now, and no fade is running. */
  settled = false;

  /** Uploads one picture that has arrived, before anything shows it. True when it did. */
  upload(renderer: THREE.WebGLRenderer): boolean {
    const name = this.arrived.shift();
    const texture = name && this.loaded.get(name);
    if (!texture) return false;
    renderer.initTexture(texture);
    return true;
  }

  private request(name: SkyName): void {
    if (this.loaded.has(name) || this.pending.has(name) || this.failed.has(name) || !this.width) return;
    this.pending.add(name);
    const ticket = this.ticket;
    void loadBitmap(`sky/${name}.jpg`, this.width).then((image) => {
      if (ticket !== this.ticket) {
        image?.close();
        return;
      }
      this.pending.delete(name);
      if (!image) {
        this.failed.add(name);
        console.warn(`[render] sky "${name}" did not load; using the computed sky`);
        return;
      }
      const texture = bitmapTexture(image, false);
      texture.wrapS = THREE.RepeatWrapping;
      texture.name = `render.sky.${name}`;
      this.loaded.set(name, texture);
      this.arrived.push(name);
    });
  }

  /** `snap` skips the cross-fade. Returns true when a fade is running or something changed. */
  update(moment: SkyMoment, dt: number, snap: boolean): boolean {
    const wanted = pickSky(moment.elevation, moment.overcast, this.b.name ?? this.a.name);
    this.request(wanted);
    const { a, b } = this;
    let changed = false;
    const target = b.name ?? a.name;
    if (wanted !== target && this.loaded.has(wanted) && !this.arrived.includes(wanted) && (this.fade === 0 || snap)) {
      changed = true;
      if (snap || this.first) {
        this.show(a, wanted);
        this.show(b, null);
        this.fade = 0;
        this.revision++;
      } else {
        this.show(b, wanted);
        this.fade = 1e-4;
      }
      this.first = false;
    }
    if (this.fade > 0) {
      changed = true;
      this.fade += dt / FADE;
      if (this.fade >= 1) {
        this.show(a, b.name);
        this.show(b, null);
        this.fade = 0;
        // Mix goes from 1 back to 0 with the same picture on screen.
        this.revision += 5 / 9;
        this.trim();
      }
    }
    this.settled = this.fade === 0 && !this.pending.size;
    this.mix.value = smoothstep(0, 1, this.fade);
    this.place(a, moment);
    this.place(b, moment);
    this.measure(moment);
    return changed;
  }

  private show(s: Slot, name: SkyName | null): void {
    s.name = name;
    s.texture.value = name ? (this.loaded.get(name) ?? null) : null;
    s.place.value.w = s.texture.value ? 1 : 0;
  }

  /** Keeps the shown picture and drops the others: a sky is the largest single texture. */
  private trim(): void {
    for (const [name, texture] of this.loaded) {
      if (name === this.a.name || name === this.b.name) continue;
      release(texture);
      this.loaded.delete(name);
    }
  }

  private place(s: Slot, moment: SkyMoment): void {
    if (!s.name) return;
    const sky = SKY.get(s.name)!;
    const body = s.name === 'night' ? moment.moon : moment.sun;
    const azimuth = Math.atan2(body.x, -body.z) / (Math.PI * 2);
    const follows = s.name === 'day' || s.name === 'golden';
    const height = Math.asin(Math.max(-1, Math.min(1, body.y)));
    s.place.value.set(sky.sunU - azimuth, follows ? elevationBend(sky.sunElevation, height) : 1, moment.level, s.texture.value ? 1 : 0);
    tintOf(s.name, moment, s.tint.value);
  }

  private measure(moment: SkyMoment): void {
    const { light, mix } = this;
    const { from } = this;
    from.fill(0);
    let weight = 0;
    for (const s of this.slots) {
      const share = s === this.a ? 1 - mix.value : mix.value;
      if (!s.name || !s.texture.value || share <= 0) continue;
      const sky = SKY.get(s.name)!;
      const t = s.tint.value;
      for (let c = 0; c < 3; c++) {
        const tinted = (c === 0 ? t.r : c === 1 ? t.g : t.b) * share * moment.level;
        from[c] += sky.mean[c] * tinted;
        from[c + 3] += sky.horizon[c] * tinted;
      }
      weight += share;
    }
    light.weight = weight;
    for (let c = 0; c < 3; c++) {
      light.mean[c] = weight > 0 ? from[c] / weight : 0;
      light.horizon[c] = weight > 0 ? from[c + 3] / weight : 0;
    }
  }

  /** Bytes of GPU memory of the pictures held now. */
  get memory(): number {
    let bytes = 0;
    for (const texture of this.loaded.values()) {
      const image = texture.image as { width: number; height: number };
      bytes += image.width * image.height * 4;
    }
    return bytes;
  }

  dispose(): void {
    this.reset();
    this.width = 0;
  }
}

function release(texture: THREE.Texture): void {
  (texture.image as ImageBitmap | null)?.close?.();
  texture.dispose();
}

/** The night picture is a grey long exposure, and cloud is lit by whatever light there is. */
function tintOf(name: SkyName, moment: SkyMoment, out: THREE.Color): void {
  if (name === 'night') out.setRGB(0.5, 0.86, 1.75);
  else if (name === 'overcast') {
    const evening = smoothstep(0.32, 0.05, moment.elevation) * (1 - moment.night);
    out.setRGB(
      (0.93 + evening * 0.16) * (1 - moment.night * 0.42),
      (1 - evening * 0.03) * (1 - moment.night * 0.12),
      (1.12 - evening * 0.2) * (1 + moment.night * 0.55),
    );
  } else out.setRGB(1, 1, 1);
}
