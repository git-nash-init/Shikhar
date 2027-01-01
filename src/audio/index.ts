/**
 * The generated soundscape: effects, ambience and music, all synthesised in code.
 * Every sound is rendered into a buffer ahead of time, in the background; playing
 * only starts buffers on a small fixed graph. It listens to the game's events and
 * watches the world, so other modules need not call it (they may; repeats within
 * 40 ms are dropped).
 */
import type { AudioApi, BiomeId, CreatureKind, GameContext, MusicState, SfxId, WeatherKind } from '../core/types';
import type * as THREE from 'three';
import { Ambience, AMBIENCE_VOICES, AMBIENCE_VOICES_UNDER_BED } from './ambience';
import type { MusicKey } from './bake';
import { SetPieceBed } from './bed';
import { Body, BodyLoops, emptyBodyState } from './body';
import { ambienceTargets, assessThreat, emptyAmbience, MusicDirector, type AmbienceInput, type Threat } from './director';
import { CREATURE_SOUNDS, DIPS, chainPitch, EVENT_COOLDOWN, HAZARD_SOUNDS, hurtInterval, itemCue, landVolume, STEP_SOUNDS, TOOL_SOUNDS, type Cue } from './mapping';
import { createMeasure } from './measure';
import { composeMix, emptyMix, emptyMixInput, slowRate } from './mix';
import { Mixer } from './mixer';
import { musicKey, MusicPlayer } from './music';
import type { Pace } from './queue';
import { SFX, type AnySfxId } from './sfx';
import { spaceFor } from './space';
import { browserEnv, browserScheduler, SoundStore } from './store';
import { airCutoff, blocked, Deduper, place, type Placement } from './spatial';
import { breathlessAmount, calmAmount, coldAmount, lowHealthAmount, proximityAmount } from './tension';
import { bossPhase, type ScoreState } from './theory';
import { ThrillScore } from './thrill';

/** Parameters of tension, ambience and music are moved ten times a second, with ramps. */
const CONTROL_STEP = 0.1;
/** The world around the listener is read on every third control step. */
const SENSE_EVERY = 3;
/** How hard the background renderer works: flat out while loading, gently in play. */
const PACE: Record<'loading' | 'idle' | 'play', Pace> = {
  loading: { budget: 8, gap: 0 },
  idle: { budget: 4, gap: 12 },
  play: { budget: 2, gap: 80 },
};
/** Music worth having ready in each place, after what is playing now. */
const RUN_MUSIC: readonly MusicKey[] = ['explore', 'danger', 'setpiece', 'boss0', 'defeat'];
const BOSS_MUSIC: readonly MusicKey[] = ['boss1', 'boss2', 'victory'];
/** A wind-up further away than this is not aimed at the hero's ears. */
const STRIKE_RANGE = 16;

type ContextCtor = new (options?: AudioContextOptions) => AudioContext;

export function createAudio(ctx: GameContext): AudioApi {
  let store: SoundStore | null = null;
  let ac: AudioContext | null = null;
  let mixer: Mixer | null = null;
  let music: MusicPlayer | null = null;
  let ambience: Ambience | null = null;
  let bed: SetPieceBed | null = null;
  let bodyLoops: BodyLoops | null = null;
  let externalSuspend = false;
  /** The context and page states, kept rather than asked for every frame. */
  let running = false;
  let pageHidden = false;
  let suspendTimer: ReturnType<typeof setTimeout> | null = null;
  let controlTimer = CONTROL_STEP;
  let senseIn = 0;
  let lastRate = 1;
  let lastHush = 0;
  /** What the music prefetch was last worked out for. */
  const wantedFor = { state: '', wanted: null as MusicKey | null, playing: null as MusicKey | null, boss: false };
  /** How far into a boss fight it is, 0..2. */
  let fightPhase = 0;
  /** The score last chosen, to notice danger passing. */
  let scored: ScoreState = 'silent';
  const offs: (() => void)[] = [];
  /** Sounds due a little later, in real seconds. */
  const later: { in: number; id: AnySfxId }[] = [];

  const director = new MusicDirector();
  const dedupe = new Deduper(0.04);
  const cooldown = new Deduper();
  const threat: Threat = { boss: false, near: false };
  const placement: Placement = { gain: 1, pan: 0, distance: 0 };
  const targets = emptyAmbience();
  const mix = emptyMix();
  const mixInput = emptyMixInput();
  const body = new Body();
  const bodyState = emptyBodyState();
  const thrill = new ThrillScore({
    cue: (id, volume = 1, pitch = 1) => playCue({ id, volume, pitch }),
    stop: (...ids) => mixer?.pool.stopId(...ids),
    dip: (depth, seconds) => mixer?.dip(depth, seconds),
  });
  /** Sounds actually started, by id; read by automated checks through the debug hook. */
  const plays: Partial<Record<AnySfxId, number>> = {};
  const world: AmbienceInput = { weather: 'clear', intensity: 0, windSpeed: 0, biome: 'camp', water: 0, fire: 0, timeOfDay: 12, calm: 0 };
  let gorge = false;

  const nowSeconds = () => performance.now() / 1000;
  const hidden = () => (pageHidden = typeof document !== 'undefined' && document.hidden);
  const gameState = () => ctx.flow?.state ?? 'boot';

  function audible(): boolean {
    if (!ac || !mixer || externalSuspend || pageHidden || ctx.debug.mute) return false;
    return running || (running = ac.state === 'running');
  }

  /** The buffers, rendered in the background from start-up. */
  function prepare(): void {
    if (store || ctx.debug.mute || typeof window === 'undefined') return;
    try {
      store = new SoundStore(browserEnv(), browserScheduler(), (Date.now() % 100000) + 1);
      store.queue.setPace(PACE.loading);
      store.start();
    } catch (error) {
      console.warn('[audio] could not prepare sounds', error);
    }
  }

  function create(): void {
    if (ac || ctx.debug.mute || typeof window === 'undefined') return;
    const w = window as unknown as { AudioContext?: ContextCtor; webkitAudioContext?: ContextCtor };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    prepare();
    if (!Ctor || !store) return;
    try {
      ac = new Ctor({ latencyHint: 'interactive' });
      const context = ac;
      // Interruptions by the system (a call, another app) arrive here.
      context.onstatechange = () => (running = context.state === 'running');
      hidden();
      mixer = new Mixer(ac, store);
      mixer.setVolumes(ctx.save.data.settings, 0);
      music = new MusicPlayer(ac, store, mixer.music);
      ambience = new Ambience(mixer);
      updateMix(0);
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
    if (!ac || !mixer) {
      store?.queue.setHalted(externalSuspend || hidden());
      return;
    }
    const off = externalSuspend || hidden();
    running = false;
    store?.queue.setHalted(off);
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

  function play(id: AnySfxId, volume = 1, pitch = 1, position?: THREE.Vector3, pan = 0): void {
    if (!audible() || !mixer) return;
    const def = SFX[id];
    if (!def) return;
    let gain = volume;
    let cutoff = 0;
    const camera = ctx.render?.camera;
    if (position && camera) {
      const e = camera.matrixWorld.elements;
      const c = camera.position;
      place(placement, c.x, c.y, c.z, e[0], e[1], e[2], position.x, position.y, position.z, def.ref, def.max);
      gain *= placement.gain;
      pan = placement.pan;
      if (gain < 0.01) return;
      const occluded = !!ctx.world?.heightAt && placement.distance > 6 && blocked((x, z) => ctx.world.heightAt(x, z), c.x, c.y, c.z, position.x, position.y, position.z);
      if (occluded) gain *= 0.75;
      cutoff = airCutoff(placement.distance, def.ref ?? 8, occluded);
    }
    if (!dedupe.accept(id, nowSeconds())) return;
    // World sounds drop and drag with slow motion; cues, the body and the interface do not.
    if (def.bus === 'sfx' || def.bus === 'ambience' || def.bus === 'bed') pitch *= slowRate(thrill.scale);
    try {
      if (!mixer.play(id, gain, pitch, pan, undefined, undefined, cutoff)) return;
      plays[id] = (plays[id] ?? 0) + 1;
      const dip = DIPS[id];
      if (dip) mixer.dip(dip[0] * Math.min(1, gain), dip[1]);
    } catch (error) {
      console.warn(`[audio] could not play ${id}`, error);
    }
  }

  /** An event-driven cue: long sounds are not restarted while they are still ringing. */
  function playCue(cue: Cue, position?: THREE.Vector3, volume = 1): void {
    if (!audible() || thrill.covers(cue.id)) return;
    const gap = EVENT_COOLDOWN[cue.id];
    if (gap !== undefined && !cooldown.accept(cue.id, nowSeconds(), gap)) return;
    play(cue.id, cue.volume * volume, cue.pitch, position);
  }

  const isBoss = (kind: CreatureKind) => !!ctx.creatures?.list().some((c) => c.boss && c.kind === kind);

  function leaveRun(): void {
    thrill.reset();
    body.reset();
    later.length = 0;
    bodyLoops?.stop();
    bodyLoops = null;
    syncBed();
  }

  /** Brings the bed in line with the set piece the score says is running. */
  function syncBed(): void {
    const wanted = thrill.setPiece?.kind ?? null;
    if (bed && bed.kind !== wanted) {
      bed.stop(thrill.ended?.fade ?? 1);
      bed = null;
    }
    thrill.ended = null;
    if (!bed && wanted && mixer && audible()) {
      try {
        bed = new SetPieceBed(mixer, wanted);
      } catch (error) {
        console.warn('[audio] set piece bed failed', error);
      }
    }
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
        if (thrill.setPiece) {
          thrill.endSetPiece(thrill.setPiece.kind, false);
          syncBed();
        }
        body.reset();
      }),
      events.on('run:started', () => {
        director.setOutcome(null);
        cooldown.clear();
        leaveRun();
      }),
      events.on('run:revived', () => {
        director.setOutcome(null);
        thrill.stunned = 0;
        play('revive');
      }),
      events.on('run:summit', () => {
        director.setOutcome('victory');
        play('summit');
      }),
      events.on('run:ended', ({ result }) => director.setOutcome(result.outcome === 'summit' ? 'victory' : result.outcome === 'died' ? 'defeat' : null)),
      events.on('runOver:phase', ({ phase, result }) => {
        if (phase !== 'results') return;
        playCue({ id: 'uiReveal', volume: 1, pitch: 1 });
        // With the meta layer, the results screen plays each step's sound itself.
        if (result?.isBest && !ctx.progress) later.push({ in: 0.9, id: 'uiBest' });
      }),
      events.on('ui:toast', () => playCue({ id: 'uiToast', volume: 1, pitch: 1 })),
      events.on('item:collected', ({ kind }) => {
        const cue = itemCue(kind);
        if (kind === 'stone') cue.pitch *= chainPitch(ctx.progress?.hud.chain ?? 0);
        playCue(cue);
      }),
      events.on('item:used', ({ kind }) => playCue(TOOL_SOUNDS[kind], undefined, kind === 'lantern' && ctx.gameplay?.run?.lanternOn === false ? 0.45 : 1)),
      events.on('hazard:triggered', ({ kind, position }) => playCue(HAZARD_SOUNDS[kind], position)),
      events.on('creature:alert', ({ kind, position }) => {
        const cue = CREATURE_SOUNDS[kind].alert;
        if (isBoss(kind) && thrill.holdBossVoice(kind, cue)) return;
        playCue(cue, position);
      }),
      events.on('creature:attack', ({ kind, position }) => {
        const p = ctx.player?.position;
        if (!p || !position || Math.hypot(position.x - p.x, position.z - p.z) <= STRIKE_RANGE) body.strike(kind, fightPhase);
        playCue(CREATURE_SOUNDS[kind].attack, position);
      }),
      events.on('creature:died', ({ kind, position }) => playCue(CREATURE_SOUNDS[kind].died, position)),
      events.on('checkpoint:reached', () => play('checkpoint')),
      events.on('thrill:nearMiss', ({ position }) => {
        if (!audible() || !cooldown.accept('thrill:nearMiss', nowSeconds(), 0.35)) return;
        thrill.nearMiss();
        // The thing that missed goes past on its own side.
        const camera = ctx.render?.camera;
        if (position && camera) {
          const e = camera.matrixWorld.elements;
          const side = (position.x - camera.position.x) * e[0] + (position.z - camera.position.z) * e[2];
          if (Math.abs(side) > 1) play('gustHit', 0.45, 1.8, undefined, Math.sign(side) * 0.7);
        }
      }),
      events.on('thrill:cinematic', ({ kind, seconds }) => {
        thrill.startCinematic(kind, seconds);
        updateMusic();
      }),
      events.on('setPiece:started', ({ kind }) => {
        thrill.startSetPiece(kind);
        syncBed();
        updateMusic();
      }),
      events.on('setPiece:ended', ({ kind, survived }) => {
        thrill.endSetPiece(kind, survived);
        syncBed();
        updateMusic();
      }),
      events.on('state:changed', ({ from, to }) => {
        if (store) {
          if (to === 'boot') store.loadRun();
          store.queue.setPace(PACE[to === 'boot' ? 'loading' : to === 'run' ? 'play' : 'idle']);
        }
        // boot -> run is a fresh run: forget how the last one ended.
        if (from === 'boot' && to === 'run') director.setOutcome(null);
        if (to === 'menu' || to === 'camp') leaveRun();
        updateMix(0.25);
        updateMusic();
      }),
    );
  }

  function updateMix(ramp: number): void {
    if (!mixer) return;
    mixInput.paused = gameState() === 'paused';
    mixInput.timeScale = thrill.scale;
    mixInput.lowHealth = bodyState.lowHealth;
    mixInput.hush = thrill.hush;
    mixInput.cover = bed?.spec.cover ?? 0;
    mixInput.stunned = thrill.stunned;
    mixer.applyMix(composeMix(mix, mixInput), ramp);
  }

  function updateMusic(): void {
    const state = gameState();
    threat.boss = false;
    threat.near = false;
    let phase = 0;
    if (state === 'run' && ctx.creatures && ctx.player) {
      const p = ctx.player.position;
      const list = ctx.creatures.list();
      assessThreat(threat, list, p.x, p.y, p.z);
      for (let i = 0; i < list.length; i++) if (list[i].boss && list[i].health > 0) phase = Math.max(phase, bossPhase(list[i].health, list[i].maxHealth));
    }
    let score: ScoreState = director.decide(state, threat, nowSeconds());
    if (state === 'run' && score !== 'victory' && score !== 'defeat') {
      if (thrill.musicHeld) score = 'silent';
      else if (thrill.current === 'bossIntro') score = 'boss';
      else if (thrill.setPiece && score !== 'boss') score = 'setpiece';
    }
    if (score === 'explore' && (scored === 'danger' || scored === 'boss')) thrill.relieved();
    scored = score;
    fightPhase = phase;
    music?.setIntensity(phase);
    music?.setState(score as MusicState);
    prefetchMusic(state, score, phase);
    music?.update();
  }

  /** Has the next loops made while the current one plays. */
  function prefetchMusic(state: string, score: ScoreState, phase: number): void {
    if (!store || !music) return;
    const now = music.playing;
    const wanted = musicKey(score, phase);
    if (state === wantedFor.state && wanted === wantedFor.wanted && now === wantedFor.playing && threat.boss === wantedFor.boss) return;
    wantedFor.state = state;
    wantedFor.wanted = wanted;
    wantedFor.playing = now;
    wantedFor.boss = threat.boss;
    const current: MusicKey[] = [];
    if (wanted) current.push(wanted);
    if (now && now !== wanted) current.push(now);
    let next: readonly MusicKey[] = [];
    if (state === 'menu') next = ['camp'];
    else if (state === 'camp') next = ['explore'];
    else if (state === 'boot') next = ['explore', 'danger'];
    else if (state === 'run' || state === 'paused') next = threat.boss ? BOSS_MUSIC : RUN_MUSIC;
    store.wantMusic(current, next);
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
    world.calm = state === 'run' && !thrill.setPiece && body.tension < 0.05 && bodyState.lowHealth === 0 ? calmAmount(thrill.sinceDanger) : 0;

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
    gorge = false;
    const features = w?.features;
    if (features) {
      for (let i = 0; i < features.length; i++) {
        const f = features[i];
        const edge = Math.max(0, Math.hypot(f.position.x - x, f.position.z - z) - f.radius);
        if (f.kind === 'river') water = Math.max(water, 1 - edge / 30);
        else if (f.kind === 'campfire') fire = Math.max(fire, 1 - edge / 16);
        else if (!atCamp && edge < 12 && (f.kind === 'cliff' || f.kind === 'cave' || f.kind === 'bridge')) gorge = true;
      }
    }
    world.water = Math.max(water, bed?.spec.river ?? 0);
    world.fire = fire;
  }

  function sporadic(id: AnySfxId, perSecond: number, dt: number): void {
    if (perSecond > 0 && Math.random() < perSecond * dt) play(id, 0.4 + Math.random() * 0.5, 1, undefined, Math.random() * 1.6 - 0.8);
  }

  /** The hero's vitals as tension amounts; all quiet outside a run or once down. */
  function senseBody(): void {
    const v = ctx.vitals;
    const up = gameState() === 'run' && !!v && v.health > 0 && !ctx.gameplay?.run?.down;
    bodyState.lowHealth = up ? lowHealthAmount(v.health, v.maxHealth) : 0;
    bodyState.cold = up ? coldAmount(v.warmth, v.maxWarmth) : 0;
    bodyState.breathless = up ? breathlessAmount(v.stamina, v.maxStamina) : 0;
    const p = ctx.player?.position;
    const list = ctx.creatures?.list();
    bodyState.proximity = up && p && list ? proximityAmount(list, p.x, p.y, p.z) : 0;
  }

  const emitBody = (id: AnySfxId, volume: number) => play(id, volume);
  const emitGrain = (id: AnySfxId, volume: number) => play(id, volume, 1, undefined, Math.random() * 1.4 - 0.7);

  /** Everything that must be timed to the frame: thrill timing, the body and delayed cues. */
  function advance(dt: number): void {
    if (!mixer) return;
    const running = gameState() === 'run';
    if (running) thrill.time(ctx.feel?.timeScale ?? 1);
    thrill.update(dt);
    if (thrill.ended || (bed?.kind ?? null) !== (thrill.setPiece?.kind ?? null)) syncBed();
    for (let i = later.length - 1; i >= 0; i--) {
      later[i].in -= dt;
      if (later[i].in <= 0) playCue({ id: later.splice(i, 1)[0].id, volume: 1, pitch: 1 });
    }
    // The body keeps its own time: a heart does not slow with the world.
    if (running) body.update(bodyState, dt, emitBody);
    bed?.tick(thrill.setPiece?.age ?? 0, emitGrain);
    // Slow motion and the hush reach the mix at once, not at the next control step.
    const rate = slowRate(thrill.scale);
    if (rate !== lastRate || thrill.hush !== lastHush) {
      lastRate = rate;
      lastHush = thrill.hush;
      controlTimer = CONTROL_STEP;
    }
  }

  /** Levels and colours, ten times a second; `step` is the time since the last. */
  function control(step: number): void {
    if (!mixer || !music || !ambience) return;
    const paused = gameState() === 'paused';
    const now = ac!.currentTime;
    senseBody();
    if (gameState() === 'run') {
      if (!bodyLoops && (body.tension > 0.01 || bodyState.cold > 0.01)) bodyLoops = new BodyLoops(mixer);
      bodyLoops?.update(body.tension, bodyState.cold, lastRate, now);
    } else if (!paused) {
      bodyLoops?.update(0, 0, 1, now);
    }
    bed?.update(thrill.setPiece?.age ?? 0, lastRate, now);
    updateMix(thrill.hush > 0 || thrill.scale < 1 ? 0.15 : 0.3);
    updateMusic();
    if (--senseIn <= 0) {
      senseIn = SENSE_EVERY;
      senseWorld();
      ambienceTargets(targets, world);
      mixer.space.set(spaceFor(world.biome, gorge, world.weather === 'snow' || world.weather === 'blizzard'));
    }
    ambience.apply(targets, step, now, lastRate, bed ? AMBIENCE_VOICES_UNDER_BED : AMBIENCE_VOICES);
    if (!paused && !thrill.setPiece && !thrill.current) {
      sporadic('birdsong', targets.birds, step);
      sporadic('chime', targets.chimes, step);
      sporadic('iceGroan', targets.groans, step);
      sporadic('flagFlap', targets.flags, step);
    }
  }

  function update(dt: number): void {
    if (!audible()) return;
    try {
      if (gameState() !== 'paused') advance(Math.min(0.1, dt));
      controlTimer += dt;
      // A hair early rather than a frame late, so that 0.05 s steps tick every other one.
      if (controlTimer >= CONTROL_STEP - 1e-6) {
        const step = Math.min(1, controlTimer);
        controlTimer = 0;
        control(step);
      }
    } catch (error) {
      console.warn('[audio] update failed', error);
    }
  }

  const gesture = () => unlock();
  const visibility = () => applySuspension();
  const GESTURES = ['pointerdown', 'touchend', 'keydown'] as const;

  return {
    init() {
      subscribe();
      prepare();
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
            musicLoop: music?.playing ?? null,
            memory: store?.memory() ?? null,
            ready: store?.ready ?? {},
            pending: store?.queue.pending ?? 0,
            longestJob: store ? { ...store.queue.longest } : null,
            ambience: ambience?.playing ?? 0,
            setPiece: bed?.kind ?? null,
            cinematic: thrill.current,
            tension: body.tension,
            body: { ...bodyState },
            space: mixer?.space.id ?? null,
            mix: mixer ? { ...mixer.mix } : null,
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
      music?.update();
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
      leaveRun();
      music?.dispose();
      ambience?.dispose();
      mixer?.pool.clear();
      store?.dispose();
      store = null;
      ac?.close().catch(() => {});
      ac = null;
      mixer = null;
      music = null;
      ambience = null;
    },
  };
}
