/**
 * The generated soundscape: effects, ambience and music, all synthesised with
 * the Web Audio API. It listens to the game's events and watches the world, so
 * other modules need not call it (they may; repeats within 40 ms are dropped).
 */
import type { AudioApi, BiomeId, GameContext, MusicState, SfxId, WeatherKind } from '../core/types';
import type * as THREE from 'three';
import { Ambience } from './ambience';
import { ambienceTargets, assessThreat, emptyAmbience, MusicDirector, type AmbienceInput, type Threat } from './director';
import { CREATURE_SOUNDS, EVENT_COOLDOWN, HAZARD_SOUNDS, hurtInterval, itemCue, landVolume, STEP_SOUNDS, TOOL_SOUNDS, type Cue } from './mapping';
import { createMeasure } from './measure';
import { Mixer } from './mixer';
import { MusicPlayer } from './music';
import { SFX, type AnySfxId } from './sfx';
import { Deduper, place, type Placement } from './spatial';

/** How far ahead music is scheduled, seconds. */
const LOOKAHEAD = 0.5;
const CONTROL_STEP = 0.25;

type ContextCtor = new (options?: AudioContextOptions) => AudioContext;

export function createAudio(ctx: GameContext): AudioApi {
  let ac: AudioContext | null = null;
  let mixer: Mixer | null = null;
  let music: MusicPlayer | null = null;
  let ambience: Ambience | null = null;
  let externalSuspend = false;
  let ducked = false;
  let suspendTimer: ReturnType<typeof setTimeout> | null = null;
  let controlTimer = 0;
  const offs: (() => void)[] = [];

  const director = new MusicDirector();
  const dedupe = new Deduper(0.04);
  const cooldown = new Deduper();
  const threat: Threat = { boss: false, near: false };
  const placement: Placement = { gain: 1, pan: 0, distance: 0 };
  const targets = emptyAmbience();
  /** Sounds actually started, by id; read by automated checks through the debug hook. */
  const plays: Partial<Record<AnySfxId, number>> = {};
  const world: AmbienceInput = { weather: 'clear', intensity: 0, windSpeed: 0, biome: 'camp', water: 0, fire: 0, timeOfDay: 12 };

  const nowSeconds = () => performance.now() / 1000;
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const gameState = () => ctx.flow?.state ?? 'boot';

  function audible(): boolean {
    return !!ac && !!mixer && ac.state === 'running' && !externalSuspend && !hidden() && !ctx.debug.mute;
  }

  function create(): void {
    if (ac || ctx.debug.mute || typeof window === 'undefined') return;
    const w = window as unknown as { AudioContext?: ContextCtor; webkitAudioContext?: ContextCtor };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return;
    try {
      ac = new Ctor({ latencyHint: 'interactive' });
      mixer = new Mixer(ac);
      mixer.setVolumes(ctx.save.data.settings, 0);
      mixer.setDucked(ducked);
      music = new MusicPlayer(ac, mixer.bank, mixer.music, (Date.now() % 100000) + 1);
      ambience = new Ambience(mixer);
    } catch (error) {
      console.warn('[audio] unavailable', error);
      ac?.close().catch(() => {});
      ac = null;
      mixer = null;
      music = null;
      ambience = null;
    }
  }

  /** Brings the context in line with "suspended by the app or hidden". */
  function applySuspension(): void {
    if (!ac || !mixer) return;
    const off = externalSuspend || hidden();
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
    if (off) {
      mixer.setSilenced(true);
      const context = ac;
      // Timers are throttled in the background, so suspend at once when hidden.
      if (hidden()) context.suspend().catch(() => {});
      else
        suspendTimer = setTimeout(() => {
          suspendTimer = null;
          context.suspend().catch(() => {});
        }, 60);
    } else {
      ac.resume().catch(() => {});
      mixer.setSilenced(false);
    }
  }

  function unlock(): void {
    try {
      create();
      if (ac && ac.state !== 'running' && !externalSuspend && !hidden()) {
        ac.resume().catch(() => {});
      }
    } catch (error) {
      console.warn('[audio] unlock failed', error);
    }
  }

  function play(id: AnySfxId, volume = 1, pitch = 1, position?: THREE.Vector3): void {
    if (!audible() || !mixer) return;
    const def = SFX[id];
    if (!def) return;
    let gain = volume;
    let pan = 0;
    const camera = ctx.render?.camera;
    if (position && camera) {
      const e = camera.matrixWorld.elements;
      const c = camera.position;
      place(placement, c.x, c.y, c.z, e[0], e[1], e[2], position.x, position.y, position.z, def.ref, def.max);
      gain *= placement.gain;
      pan = placement.pan;
      if (gain < 0.01) return;
    }
    if (!dedupe.accept(id, nowSeconds())) return;
    plays[id] = (plays[id] ?? 0) + 1;
    try {
      mixer.play(id, gain, pitch, pan);
    } catch (error) {
      console.warn(`[audio] could not play ${id}`, error);
    }
  }

  /** An event-driven cue: long sounds are not restarted while they are still ringing. */
  function playCue(cue: Cue, position?: THREE.Vector3, volume = 1): void {
    if (!audible()) return;
    const gap = EVENT_COOLDOWN[cue.id];
    if (gap !== undefined && !cooldown.accept(cue.id, nowSeconds(), gap)) return;
    play(cue.id, cue.volume * volume, cue.pitch, position);
  }

  function subscribe(): void {
    const events = ctx.events;
    offs.push(
      events.on('player:step', ({ surface, sprint }) => play(STEP_SOUNDS[surface] ?? 'stepRock', sprint ? 1 : 0.7, sprint ? 1.05 : 1)),
      events.on('player:jump', () => play('jump')),
      events.on('player:land', ({ impact }) => play('land', landVolume(impact))),
      events.on('player:dodge', () => play('dodge')),
      events.on('player:attack', () => play('axeSwing')),
      events.on('creature:hit', ({ position }) => play('axeHit', 1, 1, position)),
      events.on('player:damaged', ({ source, healthAfter }) => {
        // The blow that downs the hero has its own sound.
        if (healthAfter <= 0) return;
        const gap = hurtInterval(source);
        if (cooldown.accept(gap > 1 ? 'hurt:slow' : 'hurt', nowSeconds(), gap)) play('hurt', gap > 1 ? 0.45 : 1);
      }),
      events.on('player:died', () => {
        play('death');
        director.setOutcome('defeat');
      }),
      events.on('run:started', () => {
        director.setOutcome(null);
        cooldown.clear();
      }),
      events.on('run:revived', () => {
        director.setOutcome(null);
        play('revive');
      }),
      events.on('run:summit', () => {
        director.setOutcome('victory');
        play('summit');
      }),
      events.on('run:ended', ({ result }) => director.setOutcome(result.outcome === 'summit' ? 'victory' : result.outcome === 'died' ? 'defeat' : null)),
      events.on('item:collected', ({ kind }) => playCue(itemCue(kind))),
      events.on('item:used', ({ kind }) => playCue(TOOL_SOUNDS[kind], undefined, kind === 'lantern' && ctx.gameplay?.run?.lanternOn === false ? 0.45 : 1)),
      events.on('hazard:triggered', ({ kind, position }) => playCue(HAZARD_SOUNDS[kind], position)),
      events.on('creature:alert', ({ kind, position }) => playCue(CREATURE_SOUNDS[kind].alert, position)),
      events.on('creature:attack', ({ kind, position }) => playCue(CREATURE_SOUNDS[kind].attack, position)),
      events.on('creature:died', ({ kind, position }) => playCue(CREATURE_SOUNDS[kind].died, position)),
      events.on('checkpoint:reached', () => play('checkpoint')),
      events.on('state:changed', ({ from, to }) => {
        // boot -> run is a fresh run: forget how the last one ended.
        if (from === 'boot' && to === 'run') director.setOutcome(null);
        ducked = to === 'paused';
        mixer?.setDucked(ducked);
        updateMusic();
      }),
    );
  }

  function updateMusic(): void {
    const state = gameState();
    threat.boss = false;
    threat.near = false;
    if (state === 'run' && ctx.creatures && ctx.player) {
      const p = ctx.player.position;
      assessThreat(threat, ctx.creatures.list(), p.x, p.y, p.z);
    }
    music?.setState(director.decide(state, threat, nowSeconds()));
  }

  /** Looks around the listener for water and fire and reads the weather. */
  function senseWorld(): void {
    const w = ctx.world;
    const state = gameState();
    const atCamp = state === 'menu' || state === 'camp';
    const p = ctx.player?.position;
    const x = atCamp || !p ? 0 : p.x;
    const z = atCamp || !p ? 0 : p.z;
    const weather = w?.weather;
    world.weather = (weather?.kind ?? 'clear') as WeatherKind;
    world.intensity = weather?.intensity ?? 0;
    world.windSpeed = weather?.wind ? Math.hypot(weather.wind.x, weather.wind.z) : 0;
    world.biome = atCamp ? 'camp' : ((w?.biomeAt?.(x, z) ?? 'valley') as BiomeId);
    const stage = ctx.gameplay?.run;
    world.timeOfDay = stage ? (stage.plan.stages[stage.stageIndex]?.timeOfDay ?? 12) : 12;

    let water = 0;
    let fire = atCamp ? 0.6 : 0;
    if (w?.waterDepthAt) {
      if (w.waterDepthAt(x, z) > 0.02) water = 1;
      for (let ring = 0; ring < 3 && water === 0; ring++) {
        const r = 4 + ring * 8;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          if (w.waterDepthAt(x + Math.cos(a) * r, z + Math.sin(a) * r) > 0.02) {
            water = 0.8 - ring * 0.25;
            break;
          }
        }
      }
    }
    const features = w?.features;
    if (features) {
      for (let i = 0; i < features.length; i++) {
        const f = features[i];
        if (f.kind !== 'river' && f.kind !== 'campfire') continue;
        const edge = Math.max(0, Math.hypot(f.position.x - x, f.position.z - z) - f.radius);
        if (f.kind === 'river') water = Math.max(water, 1 - edge / 30);
        else fire = Math.max(fire, 1 - edge / 16);
      }
    }
    world.water = water;
    world.fire = fire;
  }

  function sporadic(id: AnySfxId, perSecond: number, dt: number): void {
    if (perSecond > 0 && Math.random() < perSecond * dt && mixer) mixer.play(id, 0.4 + Math.random() * 0.5, 1, Math.random() * 1.6 - 0.8);
  }

  function update(dt: number): void {
    if (!audible() || !mixer || !music || !ambience || !ac) return;
    controlTimer += dt;
    if (controlTimer >= CONTROL_STEP) {
      const step = Math.min(1, controlTimer);
      controlTimer = 0;
      try {
        updateMusic();
        senseWorld();
        ambienceTargets(targets, world);
        ambience.apply(targets, step);
        if (gameState() !== 'paused') {
          sporadic('birdsong', targets.birds, step);
          sporadic('chime', targets.chimes, step);
          sporadic('iceGroan', targets.groans, step);
        }
      } catch (error) {
        console.warn('[audio] update failed', error);
      }
    }
    music.advance(ac.currentTime + LOOKAHEAD);
  }

  const gesture = () => unlock();
  const visibility = () => applySuspension();
  const GESTURES = ['pointerdown', 'touchend', 'keydown'] as const;

  return {
    init() {
      subscribe();
      if (typeof window === 'undefined') return;
      // A safety net in case nothing calls unlock(): any touch or key will.
      for (const type of GESTURES) window.addEventListener(type, gesture, { capture: true, passive: true });
      document.addEventListener('visibilitychange', visibility);
      if (ctx.debug.enabled) {
        (window as unknown as { __shikharAudio: unknown }).__shikharAudio = {
          ...createMeasure(() => ctx.save.data.settings),
          status: () => ({
            context: ac?.state ?? 'none',
            time: ac?.currentTime ?? 0,
            music: music?.state ?? 'silent',
            voices: mixer?.pool.voices.length ?? 0,
            gains: mixer ? [mixer.music.gain.value, mixer.sfx?.gain.value] : null,
          }),
          plays,
        };
      }
    },
    update,
    unlock,
    play(id: SfxId, opts) {
      play(id, opts?.volume ?? 1, opts?.pitch ?? 1, opts?.position);
    },
    setMusicState(state: MusicState) {
      director.request(state, gameState());
      music?.setState(state);
    },
    applySettings() {
      mixer?.setVolumes(ctx.save.data.settings);
      // setVolumes restores the master level; keep it down if we are meant to be silent.
      if (externalSuspend || hidden()) mixer?.setSilenced(true);
    },
    setSuspended(suspended: boolean) {
      externalSuspend = suspended;
      applySuspension();
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      if (typeof window !== 'undefined') {
        for (const type of GESTURES) window.removeEventListener(type, gesture, { capture: true });
        document.removeEventListener('visibilitychange', visibility);
      }
      if (suspendTimer !== null) clearTimeout(suspendTimer);
      music?.dispose();
      ambience?.dispose();
      mixer?.pool.clear();
      ac?.close().catch(() => {});
      ac = null;
      mixer = null;
      music = null;
      ambience = null;
    },
  };
}
