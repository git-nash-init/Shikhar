/**
 * The hero: input to movement, reactions, camera, and the figures around the camp.
 * Movement maths lives in movement.ts, poses in pose.ts, models in humanModel.ts
 * and dogModel.ts.
 */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { CharacterId, CharacterRig, CreatureInfo, GameContext, NpcId, PlayerApi, PlayerMoveState, RemoteHero } from '../core/types';
import { CameraRig, type CameraSubject } from './cameraRig';
import { Camp } from './camp';
import { Companion } from './companion';
import { DogRig } from './dogRig';
import { faceRate, type View } from './attention';
import { FigureMaterials, gradeFor } from './figure';
import { heroEffort, heroMood, heroWeakness, type Mood, type MoodInput } from './heroMood';
import { HumanRig } from './humanRig';
import {
  ATTACK, DODGE, GRIP_SECONDS, MOVE, SCRAMBLE_ENTER, SLIDE_EXIT, SLIDE_ENTER, Pacer, SprintGate,
  angleDelta, approach, dampAngle, dodgeSpeed, fall, gradeFactor, jumpVelocity, shouldSlide, slopeAngle, wadeFactor, type Axis,
} from './movement';
import { leaveTrail, outfitOf } from './outfit';
import { Portraits } from './portraits';
import { TeammateFigure } from './remoteHero';
import { Showing } from './gestures';
import { Snowball } from './snowball';

const HURT_SECONDS = 0.3;
const VAULT_SECONDS = 0.34;
const RISE_SECONDS = 1.15;
const COLLAPSE_SECONDS = 1.2;
const REVIVE_GRACE = 2;
/** Deepest the hero sinks; in deeper water he or she floats at the chest. */
const FLOAT_DEPTH = 1.2;

export function createPlayer(ctx: GameContext): PlayerApi {
  const object = new THREE.Group();
  object.name = 'hero';
  object.visible = false;
  const position = object.position;
  const velocity = new THREE.Vector3();

  let materials: FigureMaterials | null = null;
  const getMaterials = () => (materials ??= new FigureMaterials(ctx));
  const camera = new CameraRig(ctx);
  const camp = new Camp(ctx, getMaterials);
  const companion = new Companion(ctx, getMaterials);
  const portraits = new Portraits(ctx, getMaterials);
  const extraRigs = new Set<{ dispose(): void }>();
  /** Counts one-shot movements, for teammates to see each of them start. */
  let moves = 0;

  let rig: HumanRig | null = null;
  let rigKey = '';
  let facing = 0;
  let state: PlayerMoveState = 'idle';
  let grounded = true;
  let control = false;

  const gate = new SprintGate();
  const pacer = new Pacer();
  let coyote = 0;
  let airTime = 0;
  let jumpBuffer = 0;
  let attackBuffer = 0;
  let dodgeBuffer = 0;
  let strikeTime = -1;
  let struck = false;
  let attackYaw = 0;
  let lunge = 0;
  let dodgeTime = -1;
  let dodgeCooldown = 0;
  let dodgeYaw = 0;
  let hurtTime = 0;
  let knock = 0;
  let grip = GRIP_SECONDS;
  let sliding = false;
  let vaultTime = 0;
  let deadTime = -1;
  let riseTime = -1;
  let grace = 0;
  let layerCheck = 0;
  let lastYaw = 0;
  let lastForward = 0;
  let trail = 0;

  // What the face reacts to.
  let threat: CreatureInfo | null = null;
  let scan = 0;
  let sinceAlert = 99;
  let sinceLunge = 99;
  let triumph = 0;
  let summit = -1;
  /** Playing together: a wardrobe gesture of the whole body. */
  const show = new Showing();
  /** Made while a party's run loads, with the teammates' figures: nothing is built at the first throw. */
  let ownBall: Snowball | null = null;
  let braceTime = 0;
  let chased = false;
  let exhaled = false;
  let glance = 0;

  // Scratch, reused every frame.
  const ax: Axis = { v: 0, d: 0 };
  const az: Axis = { v: 0, d: 0 };
  const ay: Axis = { v: 0, d: 0 };
  const normal = new THREE.Vector3(0, 1, 0);
  const before = new THREE.Vector3();
  const puff = new THREE.Vector3();
  const subject: CameraSubject = { position, velocity, facing: 0, lift: 0, low: 0, sprinting: false, down: false, rush: 0, threat: null, chased: false };
  const mood: Mood = { id: 'neutral', weight: 0 };
  const senses: MoodInput = { state: 'idle', health: 1, stamina: 1, warmth: 1, threat: Infinity, boss: false, sinceAlert: 99, sinceLunge: 99, windUp: false, triumph: 0, chased: false };
  const watch = new THREE.Vector3();
  const sight: View = { tier: 'low', distance: 5, fov: 56, onScreen: true, towards: -1, running: true };
  const breathOpts = { count: 3, scale: 1, direction: new THREE.Vector3() };
  const puffOpts = { count: 4, scale: 1 };

  const lantern = new THREE.PointLight(0xffa85c, 0, 9, 1.6);
  lantern.castShadow = false;
  const swoosh = makeSwoosh();
  object.add(swoosh);

  const heightAt = (x: number, z: number) => ctx.world.heightAt(x, z);

  function buildRig(id: CharacterId): void {
    const wear = outfitOf(ctx);
    const key = `${id}:${ctx.render.tier}:${wear.key}`;
    if (rig && rigKey === key) return;
    rig?.dispose();
    rig = new HumanRig(id, getMaterials(), gradeFor(ctx, 'hero'), 'axe', wear);
    rigKey = key;
    rig.anchor = object;
    rig.ground = heightAt;
    rig.onStep = footfall;
    object.add(rig.object);
  }

  function resetMotion(): void {
    velocity.set(0, 0, 0);
    gate.reset();
    pacer.reset();
    coyote = airTime = jumpBuffer = attackBuffer = dodgeBuffer = 0;
    strikeTime = dodgeTime = -1;
    dodgeCooldown = hurtTime = knock = vaultTime = grace = trail = 0;
    grip = GRIP_SECONDS;
    sliding = false;
    deadTime = riseTime = -1;
    grounded = true;
    lastForward = 0;
    threat = null;
    sinceAlert = sinceLunge = 99;
    triumph = braceTime = scan = glance = 0;
    summit = -1;
    chased = false;
    rig?.resetMotion();
    if (rig) {
      rig.wantWave = false;
      rig.brace = rig.weak = rig.effort = 0;
      rig.setGaze(null);
      rig.setExpression('neutral');
    }
  }

  function shake(amount: number): void {
    if (ctx.save.data.settings.reduceMotion !== true) ctx.render.addCameraShake(amount);
  }

  /** The nearest creature that has noticed the hero, looked up a few times a second. */
  function sense(dt: number): void {
    sinceAlert += dt;
    sinceLunge += dt;
    triumph = Math.max(0, triumph - dt);
    braceTime = Math.max(0, braceTime - dt);
    scan -= dt;
    if (threat && (threat.health <= 0 || !threat.alerted)) threat = null;
    if (scan > 0) return;
    scan = 0.2;
    const before = threat;
    threat = null;
    let best = 18;
    const list = ctx.creatures.list();
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c.alerted || c.health <= 0) continue;
      const d = Math.hypot(c.position.x - position.x, c.position.z - position.z) - (c.boss ? 4 : 0);
      if (d < best) {
        best = d;
        threat = c;
      }
    }
    if (threat && !before) sinceAlert = 0;
  }

  /** Face, gaze, breath and the state of the body, from the state of the run. */
  function feel(r: HumanRig, dt: number, sprinting: boolean): void {
    sense(dt);
    const { vitals } = ctx;
    senses.state = state;
    senses.health = vitals.health / Math.max(1, vitals.maxHealth);
    senses.stamina = vitals.stamina / Math.max(1, vitals.maxStamina);
    senses.warmth = vitals.warmth / Math.max(1, vitals.maxWarmth);
    senses.threat = threat ? Math.hypot(threat.position.x - position.x, threat.position.z - position.z) - (threat.boss ? 4 : 0) : Infinity;
    senses.boss = threat?.boss === true;
    senses.sinceAlert = sinceAlert;
    senses.sinceLunge = sinceLunge;
    senses.windUp = strikeTime >= 0 && strikeTime < ATTACK.activeEnd;
    senses.triumph = summit >= 0 ? 1 : triumph;
    senses.chased = chased;
    heroMood(senses, mood);
    r.setExpression(mood.id, mood.weight);

    if (threat && deadTime < 0) {
      watch.copy(threat.position);
      watch.y += threat.boss ? 2 : 0.8;
      r.setGaze(watch);
    } else if (chased && state !== 'dead') {
      // Quick looks over the shoulder at what is coming.
      glance = (glance + dt) % 2.6;
      watch.set(position.x - Math.sin(facing) * 2 + Math.cos(facing) * 5, position.y + 2, position.z - Math.cos(facing) * 2 - Math.sin(facing) * 5);
      r.setGaze(glance > 1.9 ? watch : null);
    } else r.setGaze(null);

    const alive = deadTime < 0 && riseTime < 0;
    r.effort = damp(r.effort, alive ? heroEffort(senses.stamina, sprinting) : 0, 2.2, dt);
    r.weak = damp(r.weak, alive && summit < 0 && dodgeTime < 0 && strikeTime < 0 && grounded ? heroWeakness(senses.health) * (sprinting ? 0.5 : 1) : 0, 4, dt);
    r.brace = damp(r.brace, braceTime > 0 && alive ? 1 : 0, braceTime > 0 ? 18 : 6, dt);

    // Breath shows in the cold, once per breath, at the mouth.
    const out = Math.sin(r.face.breath) > 0.2;
    if (out && !exhaled && alive && ctx.render.tier !== 'low' && (senses.warmth < 0.7 || ctx.world.surfaceAt(position.x, position.z) === 'snow')) {
      r.mouth(puff);
      breathOpts.direction.set(Math.sin(facing), 0.15, Math.cos(facing));
      breathOpts.scale = 0.8 + r.effort * 0.5;
      ctx.render.spawnParticles('breath', puff, breathOpts);
    }
    exhaled = out;
  }

  /** On the trail the camera is behind the hero: the face rests unless a directed moment shows it. */
  function seeFace(r: HumanRig): void {
    const eye = ctx.render.camera.position;
    const dx = eye.x - position.x, dz = eye.z - position.z;
    const flat = Math.hypot(dx, dz) || 1;
    sight.tier = ctx.render.tier;
    sight.distance = Math.hypot(flat, eye.y - position.y - 1.6);
    sight.fov = ctx.render.camera.fov;
    sight.towards = (dx * Math.sin(facing) + dz * Math.cos(facing)) / flat;
    sight.running = !camera.directing && deadTime < 0;
    r.face.rate = faceRate(sight);
  }

  function footfall(): void {
    if (!grounded) return;
    const sprint = state === 'sprint';
    const depth = ctx.world.waterDepthAt(position.x, position.z);
    const surface = depth > 0.04 ? 'water' : ctx.world.surfaceAt(position.x, position.z);
    ctx.events.emit('player:step', { surface, sprint });
    const side = rig && rig.phase < 0.5 ? 1 : -1;
    puff.set(position.x + Math.cos(facing) * 0.1 * side, position.y + 0.05 + depth, position.z - Math.sin(facing) * 0.1 * side);
    // On phones a step raises a wisp when it shows (snow, water, a sprint) and nothing otherwise.
    const low = ctx.render.tier === 'low';
    puffOpts.count = surface === 'water' ? (sprint ? 5 : 3) : low ? 2 : sprint ? 5 : 3;
    puffOpts.scale = surface === 'water' ? (sprint ? 0.65 : 0.4) : sprint ? 1.15 : 0.8;
    if (surface === 'water') ctx.render.spawnParticles('splash', puff, puffOpts);
    else if (surface === 'snow') ctx.render.spawnParticles('footSnow', puff, puffOpts);
    else if ((surface === 'dirt' && !low) || (sprint && (surface === 'dirt' || surface === 'grass' || surface === 'rock' || surface === 'stone'))) ctx.render.spawnParticles('footDust', puff, puffOpts);
    leaveTrail(ctx, puff, sprint);
  }

  function landed(impact: number): void {
    ctx.events.emit('player:land', { impact });
    rig?.land(impact);
    camera.land(impact);
    if (impact > 9) shake(clamp((impact - 9) / 16, 0.05, 0.6));
    if (impact < 3) return;
    const depth = ctx.world.waterDepthAt(position.x, position.z);
    const surface = ctx.world.surfaceAt(position.x, position.z);
    puff.set(position.x, position.y + 0.06 + depth, position.z);
    const most = ctx.render.tier === 'low' ? 8 : 22;
    puffOpts.count = Math.round(clamp(impact * 1.6, 5, most));
    puffOpts.scale = clamp(impact / 9, 0.6, 1.5);
    const wet = depth > 0.04 || surface === 'water';
    ctx.render.spawnParticles(wet ? 'splash' : surface === 'snow' || surface === 'ice' ? 'snowPuff' : 'landingDust', puff, puffOpts);
  }

  /** Turns a strike towards the closest creature in front, so taps on a phone connect. */
  function pickTarget(yaw: number): void {
    attackYaw = yaw;
    lunge = 0;
    let best = 3.6;
    const list: readonly CreatureInfo[] = ctx.creatures.list();
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.health <= 0) continue;
      const dx = c.position.x - position.x, dz = c.position.z - position.z;
      const d = Math.hypot(dx, dz);
      if (d >= best || Math.abs(c.position.y - position.y) > 2.5) continue;
      const to = Math.atan2(dx, dz);
      if (d > 0.7 && Math.abs(angleDelta(yaw, to)) > 1.3) continue;
      best = d;
      attackYaw = to;
      lunge = d > 1.5 ? 3.4 : 0;
    }
  }

  function readActions(active: boolean, yaw: number, dt: number): void {
    const input = ctx.input;
    jumpBuffer -= dt;
    attackBuffer -= dt;
    dodgeBuffer -= dt;
    // Presses are always taken, so none are left over for when control returns.
    if (input.consume('jump')) jumpBuffer = MOVE.jumpBuffer;
    if (input.consume('attack')) attackBuffer = MOVE.actionBuffer;
    if (input.consume('dodge')) dodgeBuffer = MOVE.actionBuffer;
    if (!active) {
      jumpBuffer = attackBuffer = dodgeBuffer = 0;
      return;
    }
    const stamina = ctx.vitals.stamina;
    if (dodgeBuffer > 0 && dodgeTime < 0 && dodgeCooldown <= 0 && (grounded || coyote > 0) && stamina >= DODGE.stamina) {
      dodgeBuffer = 0;
      dodgeTime = 0;
      moves++;
      dodgeYaw = yaw;
      strikeTime = -1;
      sliding = false;
      ctx.events.emit('player:dodge', {});
    }
    if (jumpBuffer > 0 && dodgeTime < 0 && (grounded || coyote > 0)) {
      jumpBuffer = coyote = 0;
      grounded = false;
      airTime = 0;
      vaultTime = 0;
      sliding = false;
      velocity.y = jumpVelocity() * lerp(0.72, 1, wadeFactor(ctx.world.waterDepthAt(position.x, position.z)));
      ctx.events.emit('player:jump', {});
    }
    if (attackBuffer > 0 && strikeTime < 0 && dodgeTime < 0 && !sliding && stamina >= ATTACK.stamina) {
      attackBuffer = 0;
      strikeTime = 0;
      moves++;
      struck = false;
      pickTarget(yaw);
    }
  }

  function advanceStrike(dt: number): void {
    if (strikeTime < 0) return;
    strikeTime += dt;
    if (!struck && strikeTime >= ATTACK.windUp) {
      struck = true;
      facing = attackYaw;
      trail = 1;
      // Listeners may keep these vectors, so each strike gets its own.
      ctx.events.emit('player:attack', {
        origin: new THREE.Vector3(position.x, position.y + 1.15, position.z),
        direction: new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing)),
        range: ATTACK.range,
        arc: ATTACK.arc,
        damage: ATTACK.damage,
      });
    }
    if (strikeTime >= ATTACK.duration) strikeTime = -1;
  }

  function move(dt: number): void {
    const { world, input } = ctx;
    const active = control && deadTime < 0 && riseTime < 0 && summit < 0 && ctx.flow.state === 'run'
      // In a shared run a directed moment is something to look at; nobody stands still for it while others fight.
      && (!camera.directing || !!ctx.coop);
    let ix = active ? input.moveX : 0;
    let iy = active ? input.moveY : 0;
    let push = Math.hypot(ix, iy);
    if (push < MOVE.deadZone) ix = iy = push = 0;
    else {
      const full = Math.min(1, push / MOVE.fullPush) / push;
      ix *= full;
      iy *= full;
      push *= full;
    }
    // Camera space to world: ahead is (sin, cos), screen right is (-cos, sin).
    const s = Math.sin(camera.yaw), c = Math.cos(camera.yaw);
    let wx = s * iy - c * ix;
    let wz = c * iy + s * ix;
    if (push > 0) {
      wx /= push;
      wz /= push;
    }
    const wishYaw = push > 0 ? Math.atan2(wx, wz) : facing;
    readActions(active, wishYaw, dt);
    advanceStrike(dt);

    // What is underfoot.
    world.normalAt(position.x, position.z, normal);
    const angle = slopeAngle(normal.y);
    const flat = Math.hypot(normal.x, normal.z);
    const rise = -(normal.x * wx + normal.z * wz) / Math.max(0.2, normal.y);
    const depth = world.waterDepthAt(position.x, position.z);
    const wade = wadeFactor(depth);
    const uphill = push > 0.2 && rise > 0.3;
    if (angle < SLIDE_EXIT) grip = Math.min(GRIP_SECONDS, grip + dt * 2);
    else if (angle > SLIDE_ENTER) grip -= uphill ? dt : dt * 5;
    const wasSliding = sliding;
    sliding = grounded && dodgeTime < 0 && depth < 0.9 && shouldSlide(angle, sliding, grip);
    if (sliding && !wasSliding) strikeTime = -1;
    const scrambling = grounded && !sliding && uphill && dodgeTime < 0 && rise > Math.tan(SCRAMBLE_ENTER);

    const steady = pacer.update(dt, active && push > 0.95 && iy > 0.7 && !threat, ctx.vitals.stamina / Math.max(1, ctx.vitals.maxStamina));
    const wantsSprint = (input.sprint || steady) && active && push > 0.5 && grounded && !sliding && !scrambling && strikeTime < 0 && dodgeTime < 0 && depth < 0.6;
    // In the air the gate keeps its state, so a jump does not break a sprint.
    const sprinting = grounded ? gate.update(wantsSprint, ctx.vitals.stamina) : gate.active && push > 0.5;

    // ---- horizontal velocity
    ax.v = velocity.x;
    az.v = velocity.z;
    if (dodgeTime >= 0) {
      const v = dodgeSpeed(dodgeTime + dt * 0.5) * lerp(0.5, 1, wade);
      dodgeTime += dt;
      ax.v = Math.sin(dodgeYaw) * v;
      az.v = Math.cos(dodgeYaw) * v;
      ax.d = ax.v * dt;
      az.d = az.v * dt;
      if (dodgeTime >= DODGE.duration) {
        dodgeTime = -1;
        dodgeCooldown = DODGE.cooldown;
      }
    } else if (sliding) {
      const v = lerp(5.5, 14, smoothstep(SLIDE_EXIT, 1.15, angle));
      const nx = flat > 0.001 ? normal.x / flat : 0, nz = flat > 0.001 ? normal.z / flat : 0;
      // Steering works across the slope only.
      const across = wx * -nz + wz * nx;
      approach(ax, nx * v - nz * across * push * 3.2, MOVE.slideControl, dt);
      approach(az, nz * v + nx * across * push * 3.2, MOVE.slideControl, dt);
    } else {
      let speed = push * (sprinting ? MOVE.sprintSpeed : MOVE.walkSpeed);
      if (scrambling) speed = push * 2.1;
      else if (grounded) speed *= gradeFactor(push > 0 ? rise : 0);
      speed *= wade;
      let tx = wx * speed, tz = wz * speed;
      if (strikeTime >= 0) {
        tx *= 0.5;
        tz *= 0.5;
        if (lunge > 0 && strikeTime < ATTACK.activeEnd) {
          tx = Math.sin(attackYaw) * lunge;
          tz = Math.cos(attackYaw) * lunge;
        }
      }
      if (hurtTime > 0) {
        tx *= 0.55;
        tz *= 0.55;
      }
      let rate: number = grounded ? (push > 0 ? MOVE.accel : MOVE.brake) : push > 0 ? MOVE.airControl : 0.35;
      if (knock > 0) rate = Math.min(rate, 3.5);
      approach(ax, tx, rate, dt);
      approach(az, tz, rate, dt);
    }
    velocity.x = ax.v;
    velocity.z = az.v;

    // ---- step, walls and ledges
    before.copy(position);
    let nx = position.x + ax.d;
    let nz = position.z + az.d;
    const travel = Math.hypot(ax.d, az.d);
    const limit = Math.max(MOVE.stepHeight, travel * 2.4);
    const step = heightAt(nx, nz) - position.y;
    if (step > limit) {
      if (step <= MOVE.vaultHeight && push > 0.2 && deadTime < 0) {
        vaultTime = VAULT_SECONDS;
      } else if (heightAt(nx, position.z) - position.y <= limit) {
        nz = position.z;
        velocity.z = 0;
      } else if (heightAt(position.x, nz) - position.y <= limit) {
        nx = position.x;
        velocity.x = 0;
      } else {
        nx = position.x;
        nz = position.z;
        velocity.x = velocity.z = 0;
      }
    }
    const { bounds } = world;
    nz = clamp(nz, bounds.minZ, bounds.maxZ);
    const centre = world.pathCenterX(nz);
    position.x = clamp(nx, centre - bounds.halfWidth, centre + bounds.halfWidth);
    position.z = nz;
    const wx0 = position.x, wz0 = position.z;
    if (world.resolveCollision(position, MOVE.radius)) {
      const px = position.x - wx0, pz = position.z - wz0;
      const pl = Math.hypot(px, pz);
      if (pl > 1e-5) {
        const into = (velocity.x * px + velocity.z * pz) / pl;
        if (into < 0) {
          velocity.x -= (into * px) / pl;
          velocity.z -= (into * pz) / pl;
        }
      }
    }

    // ---- vertical
    const deep = world.waterDepthAt(position.x, position.z);
    const floor = heightAt(position.x, position.z) + Math.max(0, deep - FLOAT_DEPTH);
    if (grounded) {
      const drop = position.y - floor;
      const walked = Math.hypot(position.x - before.x, position.z - before.z);
      if (drop > 0.3 + walked * (sliding ? 2.6 : 1.4)) {
        grounded = false;
        coyote = MOVE.coyote;
        airTime = 0;
        velocity.y = 0;
      } else {
        // Hide sudden steps in the figure, not in the logical position.
        const jolt = Math.abs(drop) - walked * Math.max(1.2, Math.tan(Math.min(angle, 1.3)) * 1.2);
        if (rig && jolt > 0.08) rig.lift += Math.sign(drop) * jolt;
        position.y = floor;
        velocity.y = 0;
      }
    }
    if (!grounded) {
      ay.v = velocity.y;
      fall(ay, dt);
      velocity.y = ay.v;
      position.y += ay.d;
      airTime += dt;
      coyote -= dt;
      if (position.y <= floor) {
        if (velocity.y <= 0.01) {
          const impact = -velocity.y;
          if (rig && floor - position.y > 0.35) rig.lift += position.y - floor;
          position.y = floor;
          velocity.y = 0;
          grounded = true;
          coyote = 0;
          if (airTime > 0.09) landed(impact);
        } else position.y = floor;
      }
    }

    // ---- facing
    const speedNow = Math.hypot(velocity.x, velocity.z);
    if (dodgeTime >= 0) facing = dampAngle(facing, dodgeYaw, 26, dt);
    else if (strikeTime >= 0) facing = dampAngle(facing, attackYaw, 22, dt);
    else if (sliding) facing = dampAngle(facing, Math.atan2(velocity.x, velocity.z), 6, dt);
    else if (push > 0 && knock <= 0) facing = dampAngle(facing, wishYaw, grounded ? MOVE.turn : 6, dt);

    // ---- state
    if (deadTime >= 0) state = 'dead';
    else if (dodgeTime >= 0) state = 'dodge';
    else if (hurtTime > 0 && strikeTime < 0) state = 'hurt';
    else if (sliding) state = 'slide';
    else if (!grounded && (airTime > 0.07 || velocity.y > 0)) state = velocity.y > 0 ? 'jump' : 'fall';
    else if (strikeTime >= 0) state = 'attack';
    else if (scrambling || vaultTime > 0) state = 'climb';
    else if (speedNow > 0.35 && (push > 0 || speedNow > 1.2)) state = sprinting ? 'sprint' : 'walk';
    else state = 'idle';

    hurtTime = Math.max(0, hurtTime - dt);
    knock = Math.max(0, knock - dt);
    vaultTime = Math.max(0, vaultTime - dt);
    dodgeCooldown = Math.max(0, dodgeCooldown - dt);
    grace = Math.max(0, grace - dt);
    animate(dt, speedNow, sprinting, depth);
  }

  function animate(dt: number, speed: number, sprinting: boolean, depth: number): void {
    if (!rig) return;
    const r = rig;
    const real = Math.hypot(position.x - before.x, position.z - before.z) / Math.max(dt, 1e-4);
    // Feet follow the distance really covered, so walls do not cause running on the spot.
    r.speed = damp(r.speed, Math.min(real, speed + 0.5), 18, dt);
    r.verticalSpeed = velocity.y;
    const ahead = grounded ? -(normal.x * Math.sin(facing) + normal.z * Math.cos(facing)) / Math.max(0.3, normal.y) : 0;
    r.slope = damp(r.slope, clamp(ahead, -1, 1), 10, dt);
    r.lift = damp(r.lift, 0, vaultTime > 0 ? 9 : 14, dt);

    const forward = velocity.x * Math.sin(facing) + velocity.z * Math.cos(facing);
    const accel = dt > 0 ? clamp((forward - lastForward) / dt, -30, 30) : 0;
    lastForward = forward;
    const turn = dt > 0 ? clamp(angleDelta(lastYaw, facing) / dt, -6, 6) : 0;
    lastYaw = facing;
    const free = state === 'walk' || state === 'sprint' || state === 'idle';
    r.lean = damp(r.lean, free ? accel * 0.009 : 0, 9, dt);
    r.bank = damp(r.bank, free ? clamp(-turn * speed * 0.011, -0.3, 0.3) : 0, 9, dt);

    const warmth = ctx.vitals.warmth / Math.max(1, ctx.vitals.maxWarmth);
    r.cold = damp(r.cold, state === 'idle' || state === 'walk' || state === 'climb' ? smoothstep(0.42, 0.18, warmth) : 0, 3, dt);
    r.strike = strikeTime;
    const lit = ctx.gameplay.run?.lanternOn === true && deadTime < 0;
    r.lantern = damp(r.lantern, lit ? 1 : 0, 8, dt);

    if (deadTime >= 0) {
      deadTime += dt;
      r.progress = Math.min(1, deadTime / COLLAPSE_SECONDS);
      r.setClip('die', 0.08);
    } else if (riseTime >= 0) {
      riseTime += dt;
      r.progress = 1 - smoothstep(0, 1, riseTime / RISE_SECONDS);
      r.setClip('rise', 0.05);
      if (riseTime >= RISE_SECONDS) riseTime = -1;
    } else if (state === 'dodge') {
      r.progress = clamp(dodgeTime / DODGE.duration, 0, 1);
      r.setClip('roll', 0.05);
    } else if (sliding) r.setClip('slide', 0.2);
    else if (!grounded && airTime > 0.05) r.setClip('air', velocity.y > 0 ? 0.09 : 0.2);
    else if (state === 'climb') {
      r.speed = Math.max(r.speed, vaultTime > 0 ? 3.2 : 0.8);
      r.setClip('scramble', 0.14);
    } else if (summit >= 0 && r.speed < 0.6) {
      summit += dt;
      r.progress = clamp(summit / 1.5, 0, 1);
      r.setClip('cheer', 0.3);
    } else if (r.speed > 0.3) r.setClip('gait', 0.13);
    else if (show.clip && state === 'idle') {
      r.calm = ctx.save.data.settings.reduceMotion === true;
      r.setClip(show.clip, 0.3);
    } else r.setClip('idle', 0.2);
    show.step(dt, r.showing);

    feel(r, dt, sprinting);
    seeFace(r);
    r.update(dt);
    ownBall?.update(r, dt);
    object.rotation.y = facing;

    // Lantern light with a restless flame.
    const t = ctx.clock.now;
    const flicker = 0.88 + 0.07 * Math.sin(t * 11.3) + 0.05 * Math.sin(t * 23.7 + 1.3) + 0.03 * Math.sin(t * 41.1);
    lantern.intensity = 8 * r.lantern * flicker;
    if (r.lantern > 0.02) r.lampPoint.getWorldPosition(lantern.position);

    // Axe trail.
    trail = Math.max(0, trail - dt / 0.17);
    swoosh.visible = trail > 0;
    (swoosh.material as THREE.MeshBasicMaterial).opacity = trail * 0.55;
    swoosh.rotation.x = (1 - trail) * 0.35;

    const slideRush = sliding ? clamp(speed / 9, 0, 1) : 0;
    const fallRush = velocity.y < -7 ? clamp((-velocity.y - 7) / 11, 0, 1) : 0;
    const runRush = sprinting && depth < 0.3 ? clamp((speed - MOVE.walkSpeed) / (MOVE.sprintSpeed - MOVE.walkSpeed), 0, 1) * 0.7 : 0;
    subject.rush = Math.max(slideRush, fallRush, runRush, dodgeTime >= 0 ? 0.45 : 0);
    subject.low = damp(subject.low, sliding ? 0.6 : 0, 6, dt);
    subject.sprinting = sprinting && speed > MOVE.walkSpeed;
  }

  const api: PlayerApi = {
    object,
    position,
    velocity,
    get facing() {
      return facing;
    },
    get state() {
      return state;
    },
    get grounded() {
      return grounded;
    },
    get invulnerable() {
      return grace > 0 || (dodgeTime >= DODGE.invulnFrom && dodgeTime <= DODGE.invulnTo);
    },
    init() {
      ctx.render.scene.add(object);
      // Always in the scene: adding a light later would recompile every shader mid-run.
      ctx.render.scene.add(lantern);
      const { events } = ctx;
      events.on('player:died', () => api.playDeath());
      events.on('player:downed', () => api.playDeath());
      events.on('player:damaged', ({ amount, source, from }) => {
        // Cold and exhaustion drain in small steps; they do not knock anyone about.
        if (source === 'cold' || source === 'exhaustion' || amount < 1) return;
        flinchFrom(from, amount);
      });
      events.on('run:started', () => {
        camp.hide();
        // Playing together there is one dog: the host's. Only the host sees it so far.
        if ((ctx.save.data.upgrades['sheruTraining'] ?? 0) > 0 && (!ctx.coop || ctx.coop.host)) companion.show(position, facing);
        else companion.hide();
      });
      events.on('run:summit', () => {
        if (deadTime < 0) summit = 0;
      });
      events.on('creature:died', ({ position: at }) => {
        if (at.distanceTo(position) < 14) triumph = 2.2;
      });
      events.on('creature:attack', ({ position: at }) => {
        if (at.distanceTo(position) < 9) sinceLunge = 0;
      });
      events.on('thrill:nearMiss', () => {
        if (deadTime >= 0) return;
        braceTime = 0.42;
        rig?.face.mood.flash('afraid', 1, 0.8);
        shake(0.14);
      });
      events.on('thrill:cinematic', ({ kind, target, seconds }) => {
        // Around the hero for the summit, else around whatever the moment is about.
        camera.playCinematic(kind, target ?? position, seconds, position, facing);
        if (kind === 'bossIntro') sinceAlert = 0;
        else if (kind === 'bossDown') triumph = Math.max(triumph, seconds + 1);
      });
      events.on('setPiece:started', ({ kind }) => {
        chased = kind === 'avalancheChase' || kind === 'stampede' || kind === 'rockslide' || kind === 'iceBreakup' || kind === 'bridgeCollapse';
      });
      events.on('setPiece:ended', ({ survived }) => {
        if (chased && survived) triumph = 1.6;
        chased = false;
      });
      events.on('state:changed', ({ to }) => {
        if (to === 'menu' || to === 'camp') {
          companion.hide();
          camp.show();
        } else camp.hide();
        if (to === 'runOver') chased = false;
      });
      events.on('meta:changed', () => {
        if (camp.refreshClimber()) camera.retarget();
      });
      if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('rigtest')) {
        void import('./rigtest').then(({ startRigTest }) => startRigTest(ctx, api, getMaterials()));
      }
    },
    spawn(characterId: CharacterId, at: THREE.Vector3) {
      camp.hide();
      companion.hide();
      buildRig(characterId);
      position.copy(at);
      // Looking down the trail.
      const { world } = ctx;
      facing = lastYaw = Math.atan2(world.pathCenterX(at.z + 16) - at.x, 16);
      state = 'idle';
      resetMotion();
      object.rotation.set(0, 0, 0);
      object.visible = true;
      camera.reset(position, facing);
      rig?.update(0);
    },
    despawn() {
      object.visible = false;
      control = false;
      lantern.intensity = 0;
      companion.hide();
      resetMotion();
      state = 'idle';
    },
    setControlEnabled(on) {
      control = on;
    },
    applyImpulse(impulse) {
      velocity.add(impulse);
      knock = 0.28;
      if (impulse.y > 0.5) {
        grounded = false;
        airTime = 0;
        coyote = 0;
      }
    },
    playHurt() {
      flinchFrom(undefined, 12);
    },
    playDeath() {
      if (deadTime >= 0) return;
      deadTime = 0;
      riseTime = -1;
      strikeTime = dodgeTime = -1;
      hurtTime = 0;
      sliding = false;
      control = false;
      state = 'dead';
      gate.reset();
    },
    revive() {
      if (deadTime < 0) return;
      deadTime = -1;
      riseTime = 0;
      grace = REVIVE_GRACE;
      velocity.set(0, 0, 0);
      state = 'idle';
      control = true;
    },
    get gesturing() {
      return rig?.showing ? (rig.clip as 'dance' | 'snowball') : null;
    },
    gesture(kind: 'dance' | 'snowball'): void {
      if (!rig || deadTime >= 0) return;
      if (kind === 'snowball') {
        if (!ownBall) return;
        ownBall.start();
      }
      // Again from the start when asked twice.
      if (rig.clip === kind) rig.setClip('idle', 0.1);
      show.ask(kind);
    },
    createRemoteHero(id: CharacterId): RemoteHero {
      // The hero's own snowball comes with the party, while the run loads.
      ownBall ??= new Snowball(ctx, heightAt);
      ownBall.enter(ctx.render.scene);
      const made = new TeammateFigure(ctx, id, getMaterials());
      const dispose = made.dispose.bind(made);
      made.dispose = () => {
        extraRigs.delete(made);
        dispose();
      };
      extraRigs.add(made);
      return made;
    },
    sample(out) {
      out.x = position.x;
      out.y = position.y;
      out.z = position.z;
      out.vx = velocity.x;
      out.vy = velocity.y;
      out.vz = velocity.z;
      out.facing = facing;
      // A blow in mid-air is a blow: `grounded` tells the rest.
      out.state = deadTime >= 0 ? 'dead' : dodgeTime >= 0 ? 'dodge' : strikeTime >= 0 ? 'attack' : state;
      out.stateSeq = moves & 15;
      out.grounded = grounded;
      out.invulnerable = api.invulnerable;
    },
    setCameraMode(mode, target) {
      camera.setMode(mode, target);
    },
    emote: (id) => camp.emote(id),
    getPortrait(id, opts) {
      return portraits.get(id, opts);
    },
    createRig(id: CharacterId | NpcId): CharacterRig {
      const made: HumanRig | DogRig = id === 'sheru' ? new DogRig(getMaterials(), gradeFor(ctx, 'dog')) : new HumanRig(id, getMaterials(), gradeFor(ctx, 'company'), 'none');
      const dispose = made.dispose.bind(made);
      made.dispose = () => {
        extraRigs.delete(made);
        dispose();
      };
      extraRigs.add(made);
      return made;
    },
    update(dt) {
      layerCheck -= dt;
      if (layerCheck <= 0) {
        layerCheck = 0.5;
        materials?.syncLayers();
      }
      // The finger turns the camera first, so this frame's steps already use the new heading.
      camera.steer(dt, facing, deadTime >= 0);
      if (camp.active) {
        camp.update(dt);
        portraits.prepare(dt);
      }
      if (object.visible) {
        move(dt);
        companion.update(dt, position, velocity, facing, deadTime >= 0, threat ? threat.position : null);
      } else subject.rush = 0;
      subject.facing = facing;
      subject.lift = rig?.lift ?? 0;
      subject.down = deadTime >= 0;
      subject.threat = object.visible && threat ? threat.position : null;
      subject.chased = object.visible && chased;
      camera.sitter = camp.sitter;
      camera.update(dt, subject);
    },
    dispose() {
      camp.dispose();
      portraits.dispose();
      companion.hide();
      for (const extra of [...extraRigs]) extra.dispose();
      ownBall?.dispose();
      ownBall = null;
      rig?.dispose();
      rig = null;
      swoosh.geometry.dispose();
      (swoosh.material as THREE.Material).dispose();
      materials?.dispose();
      materials = null;
      object.removeFromParent();
      lantern.removeFromParent();
    },
  };

  function flinchFrom(from: THREE.Vector3 | undefined, amount: number): void {
    if (deadTime >= 0) return;
    const k = clamp(amount / 18, 0.45, 1.3);
    if (strikeTime < 0 && dodgeTime < 0) moves++;
    hurtTime = HURT_SECONDS;
    shake(clamp(amount / 45, 0.12, 0.7));
    if (!rig) return;
    rig.face.mood.flash('hurt', 1.25, 0.75);
    if (!from) {
      camera.recoil(-Math.sin(facing), -Math.cos(facing), k * 0.6);
      rig.flinch(-7 * k, 2 * k);
      return;
    }
    let dx = position.x - from.x, dz = position.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    camera.recoil(dx, dz, k);
    const ahead = dx * Math.sin(facing) + dz * Math.cos(facing);
    const left = dx * Math.cos(facing) - dz * Math.sin(facing);
    rig.flinch(ahead * 9 * k, -left * 9 * k);
  }

  return api;
}

/** A thin bright arc that follows the axe head through the strike. */
function makeSwoosh(): THREE.Mesh {
  const steps = 14;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = lerp(2.0, -0.55, t);
    const glow = t * t;
    for (const [r, g] of [[0.82, 0.15], [1.12, 0.7], [1.24, 1]] as const) {
      pos.push(lerp(-0.42, 0.1, t), Math.sin(a) * r, Math.cos(a) * r);
      const v = glow * g;
      col.push(v, v, v);
    }
    if (i > 0) {
      const b = i * 3;
      for (const k of [0, 1]) idx.push(b + k - 3, b + k - 2, b + k, b + k, b + k - 2, b + k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xdfeeff, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  mesh.position.set(0, 1.25, 0.15);
  mesh.visible = false;
  mesh.name = 'swoosh';
  return mesh;
}
