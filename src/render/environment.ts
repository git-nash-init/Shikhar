/**
 * Turns the world's EnvironmentState into smoothed light, fog and grade values.
 * No WebGL here. Every array is allocated once and rewritten in place.
 */
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { BiomeId, EnvironmentState, WeatherKind } from '../core/types';
import { SKY_HEIGHT, SKY_WIDTH, computeSky, sampleSky, sunTransmittance } from './atmosphere';
import { keyLightAt, sunDirectionAt, sunElevationSin, type Direction } from './sun';

const BIOMES: readonly BiomeId[] = ['camp', 'valley', 'forest', 'ruins', 'glacier'];
const WEATHERS: readonly WeatherKind[] = ['clear', 'mist', 'snow', 'blizzard'];

interface Grade {
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  saturation: number;
  contrast: number;
}

/** Lift moves shadows, gain moves highlights. */
export const GRADES: Record<BiomeId, Grade> = {
  camp: { lift: [0.007, 0.003, -0.001], gamma: [1.01, 1, 0.98], gain: [1.05, 1.0, 0.94], saturation: 1.0, contrast: 1.1 },
  valley: { lift: [0.006, 0.003, -0.002], gamma: [1.01, 1.0, 0.98], gain: [1.06, 1.005, 0.93], saturation: 0.97, contrast: 1.12 },
  forest: { lift: [-0.003, 0.004, 0.004], gamma: [0.98, 1.02, 1.0], gain: [0.95, 1.04, 0.98], saturation: 0.98, contrast: 1.12 },
  ruins: { lift: [0.009, 0.004, -0.002], gamma: [1.02, 1.0, 0.95], gain: [1.09, 1.0, 0.86], saturation: 0.94, contrast: 1.14 },
  glacier: { lift: [-0.003, 0.001, 0.009], gamma: [0.97, 1.0, 1.05], gain: [0.94, 1.0, 1.09], saturation: 0.98, contrast: 1.14 },
};

/** Average colour of the ground, for light bounced back up. */
const GROUND: Record<BiomeId, [number, number, number]> = {
  camp: [0.16, 0.17, 0.09],
  valley: [0.13, 0.17, 0.07],
  forest: [0.07, 0.1, 0.05],
  ruins: [0.2, 0.17, 0.12],
  glacier: [0.62, 0.68, 0.76],
};

/** How visible sunbeams are in the air of each biome. */
const HAZE: Record<BiomeId, number> = { camp: 0.6, valley: 0.6, forest: 1.15, ruins: 0.8, glacier: 0.55 };

/** Overall brightness of the sky dome relative to the raw scattering result. */
const SKY_GAIN = 17;
const SUN_GAIN = 4.3;

/** Average brightness of the sky picture against the sine of the sun's elevation. */
const SKY_LEVELS: readonly (readonly [number, number])[] = [
  [-0.3, 0.075],
  [-0.14, 0.095],
  [-0.05, 0.22],
  [0.03, 0.36],
  [0.12, 0.4],
  [0.3, 0.42],
  [0.8, 0.44],
];

/** Interpolates the table in ratios, as eyes judge brightness. */
export function skyLevelAt(elevation: number): number {
  const table = SKY_LEVELS;
  if (elevation <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (elevation > table[i][0]) continue;
    const t = (elevation - table[i - 1][0]) / (table[i][0] - table[i - 1][0]);
    return Math.exp(lerp(Math.log(table[i - 1][1]), Math.log(table[i][1]), t));
  }
  return table[table.length - 1][1];
}

/** Rows of the computed sky worked out per frame while the sun moves; all at once costs a visible hitch. */
const ROWS_PER_FRAME = 2;
const NIGHT_FLOOR = [0.042, 0.068, 0.13] as const;
const TWILIGHT = [0.09, 0.13, 0.26] as const;
const AFTERGLOW = [0.75, 0.3, 0.1] as const;

export class EnvironmentModel {
  // Smoothed inputs.
  hour = 9;
  visibility = 420;
  windX = 1;
  windZ = 0;
  private readonly biomeMix = [1, 0, 0, 0, 0];
  private readonly weatherMix = [1, 0, 0, 0];
  private readonly target = { hour: 9, visibility: 420, windX: 1, windZ: 0, biome: 0, weather: 0, intensity: 0 };
  private intensity = 0;
  private snapNext = true;

  // Derived outputs.
  readonly sky = new Float32Array(SKY_WIDTH * SKY_HEIGHT * 4);
  /** Bumped whenever `sky` changes. */
  skyVersion = 0;
  /** Direction of the light that casts shadows. */
  readonly keyDirection: Direction = { x: 0.4, y: 0.8, z: 0.3 };
  /** True sun position for the sky, below the horizon at night. */
  readonly skySun: Direction = { x: 0.4, y: 0.8, z: 0.3 };
  readonly keyColor = [1, 1, 1];
  /** Colour of the bright haze around the sun. */
  readonly glowColor = [1, 1, 1];
  readonly fogColor = [0.6, 0.7, 0.8];
  readonly skyTint = [0.4, 0.5, 0.7];
  /** The same two for the computed sky alone; `blendSky` mixes in the picture. */
  private readonly computedFog = [0.6, 0.7, 0.8];
  private readonly computedTint = [0.4, 0.5, 0.7];
  /** Average brightness of the sky picture. */
  skyLevel = 0.4;
  /** Sine of the sun's elevation. */
  elevation = 0.5;
  overcast = 0;
  /** How much cloud hides the blue: mist lies in the valley and leaves the sky above it. */
  cover = 0;
  /** True once after a jump in time or place: skies and exposure should not fade. */
  jumped = true;
  readonly ground = [0.13, 0.17, 0.07];
  readonly lift = [0, 0, 0];
  readonly gamma = [1, 1, 1];
  readonly gain = [1, 1, 1];
  saturation = 1;
  contrast = 1;
  exposure = 1;
  keyIntensity = 1;
  day = 1;
  /** 0 by day, 1 in full night. */
  night = 0;
  cloudiness = 0.3;
  fogNear = 60;
  fogFar = 420;
  heightFog = 0;
  shafts = 0.6;
  /** Strength of the sunbeams marched through the shadow map. */
  beams = 0;
  snowfall = 0;
  blizzard = 0;
  mist = 0;
  motes = 0;
  /** 0..1 fraction of snowy ground around. */
  glacier = 0;
  /** True while something still moves towards its target. */
  dirty = true;

  private skyHour = -99;
  /** The next sky, while it is being worked out. */
  private readonly nextSky = new Float32Array(SKY_WIDTH * SKY_HEIGHT * 4);
  private readonly nextSun: Direction = { x: 0, y: 1, z: 0 };
  private nextRow = -1;
  private nextElevation = 0;

  /** The next target is applied at once (new run, camp, first frame). */
  snap(): void {
    this.snapNext = true;
  }

  set(env: EnvironmentState): void {
    const t = this.target;
    t.hour = ((env.timeOfDay % 24) + 24) % 24;
    t.visibility = clamp(env.weather.visibility, 45, 3000);
    t.windX = env.weather.wind.x;
    t.windZ = env.weather.wind.z;
    t.biome = Math.max(0, BIOMES.indexOf(env.biome));
    t.weather = Math.max(0, WEATHERS.indexOf(env.weather.kind));
    t.intensity = clamp(env.weather.intensity, 0, 1);
    if (this.snapNext) {
      this.snapNext = false;
      this.jumped = true;
      this.advance(1e6);
    }
  }

  /** Moves the smoothed values towards the target and refreshes everything derived. */
  advance(dt: number): void {
    const t = this.target;
    let dh = t.hour - this.hour;
    if (dh > 12) dh -= 24;
    if (dh < -12) dh += 24;
    const hourStep = dh * (1 - Math.exp(-0.45 * dt));
    this.hour = (this.hour + hourStep + 24) % 24;
    let moved = Math.abs(dh) > 0.002;

    const slow = 0.5;
    const visibility = damp(this.visibility, t.visibility, slow, dt);
    moved = moved || Math.abs(visibility - this.visibility) > 0.02;
    this.visibility = visibility;
    this.windX = damp(this.windX, t.windX, 1, dt);
    this.windZ = damp(this.windZ, t.windZ, 1, dt);
    const intensity = damp(this.intensity, t.intensity, slow, dt);
    moved = moved || Math.abs(intensity - this.intensity) > 1e-4;
    this.intensity = intensity;
    for (let i = 0; i < BIOMES.length; i++) {
      const next = damp(this.biomeMix[i], i === t.biome ? 1 : 0, slow, dt);
      moved = moved || Math.abs(next - this.biomeMix[i]) > 1e-4;
      this.biomeMix[i] = next;
    }
    for (let i = 0; i < WEATHERS.length; i++) {
      const next = damp(this.weatherMix[i], i === t.weather ? 1 : 0, slow, dt);
      moved = moved || Math.abs(next - this.weatherMix[i]) > 1e-4;
      this.weatherMix[i] = next;
    }
    const whole = dt > 100 || this.skyHour === -99;
    if (!whole) moved = this.continueSky() || moved;
    if (moved || this.dirty) this.derive(whole);
    this.dirty = false;
  }

  /** Works out a few more rows of the next sky. True when it was finished and shown. */
  private continueSky(): boolean {
    if (this.nextRow < 0) return false;
    const end = Math.min(SKY_HEIGHT, this.nextRow + ROWS_PER_FRAME);
    computeSky(this.nextSun, this.nextSky, this.nextRow, end);
    this.nextRow = end;
    if (end < SKY_HEIGHT) return false;
    this.nextRow = -1;
    this.sky.set(this.nextSky);
    this.finishSky(this.nextElevation);
    this.skyVersion++;
    return true;
  }

  private derive(whole: boolean): void {
    const { hour, biomeMix, weatherMix, intensity } = this;
    const elevation = sunElevationSin(hour);
    const key = keyLightAt(hour, this.keyDirection);
    this.day = key.day;
    this.elevation = elevation;
    this.night = smoothstep(0.02, -0.18, elevation);

    sunDirectionAt(hour, this.skySun);
    if (whole) {
      if (Math.abs(hour - this.skyHour) > 1e-4) {
        this.skyHour = hour;
        this.nextRow = -1;
        computeSky(this.skySun, this.sky);
        this.finishSky(elevation);
        this.skyVersion++;
      }
    } else if (this.nextRow < 0 && Math.abs(hour - this.skyHour) > 0.02) {
      this.skyHour = hour;
      this.nextSun.x = this.skySun.x;
      this.nextSun.y = this.skySun.y;
      this.nextSun.z = this.skySun.z;
      this.nextElevation = elevation;
      this.nextRow = 0;
    }

    const mist = weatherMix[1] * (0.45 + 0.55 * intensity);
    const snow = weatherMix[2] * (0.4 + 0.6 * intensity);
    const blizzard = weatherMix[3] * (0.5 + 0.5 * intensity);
    this.mist = mist;
    this.snowfall = clamp(snow + blizzard, 0, 1);
    this.blizzard = blizzard;
    this.cloudiness = clamp(0.32 + mist * 0.5 + snow * 0.5 + blizzard * 0.68, 0, 1);
    const overcast = smoothstep(0.35, 1, this.cloudiness);
    this.overcast = overcast;
    this.cover = clamp(snow + blizzard + mist * 0.3, 0, 1);
    // Mist is thin enough for the sun to come through; snow cloud is not.
    const dimmed = clamp(overcast - mist * 0.5, 0, 1);
    // Cloud lit from above is brighter than blue sky by day and darker at night.
    this.skyLevel = skyLevelAt(elevation) * lerp(1, lerp(1.35, 0.8, this.night), this.cover);
    this.glacier = biomeMix[4];
    const lush = biomeMix[0] + biomeMix[1] + biomeMix[2] * 0.8 + biomeMix[3] * 0.7;
    this.motes = lush * (1 - this.snowfall) * lerp(1, 0.35, mist);

    // Key light.
    sunTransmittance(Math.max(elevation, 0.045), this.keyColor);
    const c = this.keyColor;
    const peak = Math.max(c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) c[i] = Math.pow(c[i] / peak, 0.85);
    const lowSun = 1 - smoothstep(0.05, 0.4, elevation);
    if (key.day > 0.5) {
      this.keyIntensity = SUN_GAIN * lerp(1, 0.78, lowSun) * key.strength * lerp(1, lerp(0.42, 0.13, blizzard), dimmed);
    } else {
      c[0] = 0.55;
      c[1] = 0.72;
      c[2] = 1;
      this.keyIntensity = 1.3 * key.strength * lerp(1, 0.6, overcast);
    }

    // Fog follows the sky just above the horizon, away from the sun.
    const h = sampleSky(this.sky, 0.03, 2.2, this.computedFog);
    const z = sampleSky(this.sky, 0.55, 1.6, this.computedTint);
    const grey = (h[0] + h[1] + h[2]) / 3;
    const white = overcast * 0.75;
    for (let i = 0; i < 3; i++) {
      const cool = i === 2 ? 1.12 : i === 1 ? 1.02 : 0.94;
      h[i] = lerp(lerp(h[i], z[i], 0.3), grey * 0.78 * cool, white);
      z[i] = lerp(z[i], grey * 0.7 * cool, white);
    }
    const glow = this.glowColor;
    const glowGain = lerp(1.5, 0.3, dimmed) * key.strength * (key.day > 0.5 ? 1 : 0.12);
    for (let i = 0; i < 3; i++) glow[i] = c[i] * glowGain;

    for (let i = 0; i < 3; i++) {
      this.ground[i] = 0;
      this.lift[i] = 0;
      this.gamma[i] = 0;
      this.gain[i] = 0;
    }
    this.saturation = 0;
    this.contrast = 0;
    this.shafts = 0;
    for (let b = 0; b < BIOMES.length; b++) {
      const w = biomeMix[b];
      const grade = GRADES[BIOMES[b]];
      for (let i = 0; i < 3; i++) {
        this.ground[i] += GROUND[BIOMES[b]][i] * w;
        this.lift[i] += grade.lift[i] * w;
        this.gamma[i] += grade.gamma[i] * w;
        this.gain[i] += grade.gain[i] * w;
      }
      this.saturation += grade.saturation * w;
      this.contrast += grade.contrast * w;
      this.shafts += HAZE[BIOMES[b]] * w;
    }
    // Evening warms every biome; night cools and desaturates.
    const evening = lowSun * (1 - this.night);
    this.gain[0] *= 1 + evening * 0.05 - this.night * 0.08;
    this.gain[2] *= 1 - evening * 0.07 + this.night * 0.12;
    this.lift[2] += this.night * 0.012 + evening * 0.006;
    this.saturation *= lerp(1, 0.86, this.night) * lerp(1, 0.9, overcast);
    this.exposure = lerp(1.0, 1.75, this.night) * lerp(1, 1.42, evening) * lerp(1, 1.12, overcast);
    this.shafts *= lerp(1, 0.3, dimmed) * (1 + mist * 0.7) * (1 + evening * 0.35) * key.strength;

    // Beams need something in the air and a sun that comes in from the side.
    this.beams = (0.05 + evening * 0.14 + mist * 0.36) * lerp(0.75, 1.25, clamp(biomeMix[2] + biomeMix[3] * 0.5, 0, 1)) * lerp(1, 0.15, dimmed) * key.strength;
    // Snow fields are a light meter's 'overexposed': stop down.
    this.exposure *= lerp(1, 0.58, this.glacier * (1 - this.night));

    this.fogFar = this.visibility * 1.1;
    this.fogNear = this.visibility * lerp(0.12, 0.02, clamp(mist + blizzard + snow * 0.6, 0, 1));
    this.heightFog = 0.0011 + mist * 0.012 + blizzard * 0.004 + biomeMix[2] * 0.0016;
  }

  /** Final fog and fill colours: the picture that is up, in proportion, over the computed sky. */
  blendSky(light: { weight: number; mean: readonly number[]; horizon: readonly number[] }): void {
    const { weight } = light;
    for (let c = 0; c < 3; c++) {
      const haze = lerp(light.horizon[c], light.mean[c], this.cover * 0.65);
      // Haze is lit by the sky above it: never plain grey by day.
      const airy = c === 0 ? 0.93 : c === 1 ? 0.995 : 1.09;
      this.fogColor[c] = lerp(this.computedFog[c], haze, weight) * lerp(1, airy, 1 - this.night);
      this.skyTint[c] = lerp(this.computedTint[c], light.mean[c], weight);
    }
  }

  /** Scales raw scattering to scene units, compresses the horizon and adds a night floor. */
  private finishSky(elevation: number): void {
    const night = smoothstep(0.05, -0.2, elevation);
    const sky = this.sky;
    for (let row = 0; row < SKY_HEIGHT; row++) {
      const v = row / (SKY_HEIGHT - 1);
      const horizonGlow = 1 - v;
      for (let col = 0; col < SKY_WIDTH; col++) {
        const o = (row * SKY_WIDTH + col) * 4;
        const towardsSun = 1 - col / (SKY_WIDTH - 1);
        // Afterglow: a warm band low in the sky where the sun went down.
        const dusk = Math.exp(-(((elevation + 0.03) / 0.09) ** 2)) * horizonGlow * horizonGlow * (0.15 + towardsSun * 0.85);
        for (let c = 0; c < 3; c++) {
          const raw = sky[o + c] * SKY_GAIN;
          const mapped = raw / (1 + raw * 0.55);
          const floor = NIGHT_FLOOR[c] * (0.55 + horizonGlow * 0.75) * night;
          const twilight = TWILIGHT[c] * Math.exp(-(((elevation + 0.02) / 0.12) ** 2)) * (0.5 + 0.5 * v);
          sky[o + c] = mapped + floor + twilight + AFTERGLOW[c] * dusk * 0.9;
        }
        sky[o + 3] *= SKY_GAIN;
      }
    }
  }

  /** Cheap change signature for deciding when to re-bake the environment map. */
  signature(out: number[]): void {
    out[0] = this.hour * 6;
    out[1] = this.cloudiness * 5;
    out[2] = Math.log(this.fogFar) * 3;
    out[3] = this.glacier * 4;
    out[4] = this.biomeMix[2] * 3;
    out[5] = this.biomeMix[3] * 3;
  }
}
