/** Weather and time of day along the run: pure state, eased and gusty. */
import { clamp, lerp, smoothstep } from '../core/noise';
import { Noise2D } from '../core/noise';
import type { BiomeId, WeatherKind, WeatherState } from '../core/types';

export interface WeatherStage { biome: BiomeId; zStart: number; zEnd: number; weather: WeatherKind; timeOfDay: number }

const VISIBILITY: Record<WeatherKind, readonly [number, number]> = {
  // [barely, fully] developed, in metres.
  clear: [2700, 2300],
  mist: [1500, 380],
  snow: [1400, 340],
  blizzard: [260, 55],
};
const WIND: Record<WeatherKind, readonly [number, number]> = {
  clear: [1.2, 3], mist: [0.5, 1.2], snow: [2.5, 6], blizzard: [8, 17],
};
/** Weather's own chill on top of place and hour. */
const CHILL: Record<WeatherKind, number> = { clear: 0, mist: -2, snow: -4, blizzard: -10 };
const WARMTH: Record<BiomeId, number> = { camp: 4, valley: 7, forest: 4, ruins: 0, glacier: -9 };
/** How developed each kind is when a stage simply asks for it. */
const USUAL: Record<WeatherKind, number> = { clear: 0.3, mist: 0.65, snow: 0.6, blizzard: 0.75 };

const falling = (kind: WeatherKind) => kind === 'snow' || kind === 'blizzard';

export class WeatherSystem {
  readonly state: WeatherState = { kind: 'clear', intensity: 0.3, wind: { x: 1, z: 0 }, temperature: 2, visibility: 2500 };
  timeOfDay = 8;
  biome: BiomeId = 'camp';
  private stages: readonly WeatherStage[] = [];
  private noise = new Noise2D(1);
  private clock = 0;
  private stage = 0;
  private forced: { kind: WeatherKind; intensity: number; stage: number; age: number } | null = null;

  /** Starts a run (or the camp when `stages` is empty) with the weather already settled. */
  begin(stages: readonly WeatherStage[], seed: number, camp?: { hour: number }): void {
    this.stages = stages;
    this.noise = new Noise2D(seed ^ 0x77e1);
    this.clock = 0;
    this.stage = 0;
    this.forced = null;
    this.biome = stages.length ? stages[0].biome : 'camp';
    this.timeOfDay = stages.length ? stages[0].timeOfDay : (camp?.hour ?? 7);
    this.state.kind = stages.length ? stages[0].weather : 'clear';
    this.state.intensity = USUAL[this.state.kind];
    this.derive(1);
  }

  force(kind: WeatherKind, intensity: number): void {
    this.forced = { kind, intensity: clamp(intensity, 0, 1), stage: this.stage, age: 0 };
  }

  /** Returns true when the kind of weather changed during this step. */
  update(dt: number, z: number): boolean {
    this.clock += dt;
    let kind: WeatherKind = 'clear';
    let target = USUAL.clear;
    const { stages } = this;
    if (stages.length) {
      let i = 0;
      while (i < stages.length - 1 && z >= stages[i].zEnd) i++;
      this.stage = i;
      const stage = stages[i];
      this.biome = stage.biome;
      kind = stage.weather;
      target = USUAL[kind];
      // Changeable skies: each stage swells and slackens a little.
      target = clamp(target + 0.14 * this.noise.get(this.clock * 0.02, i * 9), 0.05, 1);
      this.timeOfDay = this.hourAt(z);
      if (this.forced) {
        this.forced.age += dt;
        // A forced squall lasts until gameplay says otherwise or the hero climbs out of it.
        if (this.forced.stage !== i && this.forced.age > 20) this.forced = null;
      }
    }
    if (this.forced) {
      kind = this.forced.kind;
      target = this.forced.intensity;
    }
    const state = this.state;
    let changed = false;
    if (state.kind !== kind) {
      // Snow deepens straight into a blizzard; anything else clears before it turns.
      if (falling(state.kind) && falling(kind)) {
        state.kind = kind;
        changed = true;
      } else {
        state.intensity += (0 - state.intensity) * (1 - Math.exp(-0.9 * dt));
        if (state.intensity < 0.1) {
          state.kind = kind;
          changed = true;
        }
      }
    } else {
      const pace = kind === 'blizzard' ? 0.55 : 0.3;
      state.intensity += (target - state.intensity) * (1 - Math.exp(-pace * dt));
    }
    this.derive(1 - Math.exp(-0.6 * dt));
    return changed;
  }

  private hourAt(z: number): number {
    const { stages } = this;
    const mid = (s: WeatherStage) => (s.zStart + s.zEnd) / 2;
    if (z <= mid(stages[0])) return stages[0].timeOfDay;
    for (let i = 0; i + 1 < stages.length; i++) {
      const a = mid(stages[i]);
      const b = mid(stages[i + 1]);
      if (z > b) continue;
      let delta = stages[i + 1].timeOfDay - stages[i].timeOfDay;
      if (delta > 12) delta -= 24;
      if (delta < -12) delta += 24;
      return (stages[i].timeOfDay + delta * smoothstep(0, 1, (z - a) / (b - a)) + 24) % 24;
    }
    return stages[stages.length - 1].timeOfDay;
  }

  private derive(blend: number): void {
    const { state, clock, noise } = this;
    const k = state.intensity;
    const visibility = lerp(VISIBILITY[state.kind][0], VISIBILITY[state.kind][1], k);
    // Visibility moves in ratios, so ease its logarithm.
    state.visibility = Math.exp(lerp(Math.log(state.visibility), Math.log(visibility), blend));
    const gust = 1 + 0.45 * noise.get(clock * 0.23, 3) + 0.2 * noise.get(clock * 0.9, 8);
    const speed = lerp(WIND[state.kind][0], WIND[state.kind][1], k) * gust;
    const heading = 2.6 + 0.9 * noise.get(clock * 0.03, 40); // mostly down the valley
    state.wind.x = lerp(state.wind.x, Math.sin(heading) * speed, Math.min(1, blend * 1.5));
    state.wind.z = lerp(state.wind.z, Math.cos(heading) * speed, Math.min(1, blend * 1.5));
    // Warmest at three in the afternoon, coldest before dawn.
    const daily = 4 * Math.cos(((this.timeOfDay - 15) / 24) * Math.PI * 2);
    const felt = WARMTH[this.biome] + daily - 3 + CHILL[state.kind] * k - speed * 0.22;
    state.temperature = lerp(state.temperature, clamp(felt, -30, 12), blend);
  }
}
