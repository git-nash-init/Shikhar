/** Animation in code. Each animator reads a Creature's state and sets joint targets on its Rig. */
import type { Creature } from '../creature';
import { wrapAngle } from '../kinds';
import type { Leg, Rig } from './rig';

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export interface Animator {
  update(c: Creature, dt: number): void;
}

/** Shared timing: how far into the wind-up and strike poses the creature is, and how it is moving. */
class Motion {
  wind = 0;
  strike = 0;
  phase = 0;
  /** 0 standing, 1 moving. */
  go = 0;
  /** 0 walk, 1 full run. */
  run = 0;
  speed = 0;
  lookYaw = 0;
  lookPitch = 0;
  flinch = 0;
  rate = 10;
  dead = 0;
  /** Trembling effort at the top of a wind-up. */
  strain = 0;
  /** Smoothed turning, about -1..1. */
  bend = 0;
  private lastHeading = 0;

  read(c: Creature, dt: number, stride: (speed: number, run: number) => number): void {
    const t = c.stateSpan > 0 ? clamp(c.stateTime / c.stateSpan, 0, 1) : 0;
    this.wind = 0;
    this.strike = 0;
    this.rate = 10;
    this.strain = 0;
    if (c.state === 'windup') {
      this.wind = smooth(c.stateTime / Math.min(0.4, c.stateSpan * 0.55));
      this.rate = 14;
      this.strain = Math.sin(c.age * 42) * smooth((t - 0.35) * 2);
    } else if (c.state === 'travel') {
      this.strike = smooth(t * 1.6);
      this.wind = 1 - this.strike;
      this.rate = 26;
    } else if (c.state === 'active') {
      this.strike = 1;
      this.rate = 32;
    } else if (c.state === 'recover') {
      this.strike = 1 - smooth((t - 0.25) * 1.4);
      this.rate = 8;
    } else if (c.state === 'stagger') this.rate = 18;
    this.dead = c.state === 'dead' ? t : 0;

    const turn = wrapAngle(c.heading - this.lastHeading) / Math.max(dt, 1e-3);
    const turned = Math.abs(turn);
    this.bend += (clamp(turn * 0.16, -0.5, 0.5) - this.bend) * Math.min(1, dt * 7);
    this.lastHeading = c.heading;
    const moving = c.state === 'travel' || c.state === 'dead' ? 0 : Math.max(c.speed, Math.min(0.9, turned * 0.45));
    this.speed += (moving - this.speed) * Math.min(1, dt * 10);
    this.go = smooth(this.speed / 0.6);
    this.run = smooth((this.speed - c.def.walk * 1.3) / Math.max(0.5, c.def.run * 0.8 - c.def.walk * 1.3));
    this.phase = (this.phase + (this.speed * dt) / stride(this.speed, this.run)) % 1;

    // Eyes on the hero when it matters, otherwise an idle look around.
    const interested = c.alerted || c.state === 'warn' || c.state === 'alert';
    const yaw = interested ? clamp(wrapAngle(Math.atan2(c.toHeroX, c.toHeroZ) - c.heading), -1.25, 1.25) : Math.sin(c.age * 0.37 + c.id) * Math.sin(c.age * 0.9) * 0.6;
    this.lookYaw += (yaw - this.lookYaw) * Math.min(1, dt * 6);
    this.lookPitch = interested ? 0 : Math.sin(c.age * 0.53 + c.id * 2) * 0.12;
    this.flinch = Math.max(c.flash, c.state === 'stagger' ? 1 - t : 0);
  }
}

/** Foot path for one leg: planted and sliding back with the ground, then lifted forward. */
function step(leg: Leg, phase: number, stance: number, reach: number, lift: number, weight: number): void {
  const p = phase - Math.floor(phase);
  if (p < stance) leg.dz += mix(reach, -reach, p / stance) * weight;
  else {
    const u = (p - stance) / (1 - stance);
    leg.dz += mix(-reach, reach, smooth(u)) * weight;
    leg.dy += Math.sin(Math.PI * u) * lift * weight;
    leg.toe += Math.sin(Math.PI * u) * 0.6 * weight;
  }
}

// ---------------------------------------------------------------- four-legged

interface QuadStyle {
  /** Stride length at a walk and at full run, metres. */
  strideWalk: number;
  strideRun: number;
  lift: number;
  /** Head height change while walking and while hunting. */
  headWalk: number;
  headHunt: number;
  crouch: number;
  tail: number;
  bounce: number;
}

const QUAD_STYLE: Record<'wolf' | 'leopard' | 'bear' | 'yak', QuadStyle> = {
  wolf: { strideWalk: 0.75, strideRun: 1.9, lift: 0.12, headWalk: 0.22, headHunt: 0.35, crouch: 0.05, tail: 0.25, bounce: 0.06 },
  leopard: { strideWalk: 0.8, strideRun: 2.2, lift: 0.1, headWalk: 0.25, headHunt: 0.42, crouch: 0.11, tail: 0.35, bounce: 0.07 },
  bear: { strideWalk: 1.0, strideRun: 2.4, lift: 0.14, headWalk: 0.2, headHunt: 0.12, crouch: 0.03, tail: 0, bounce: 0.09 },
  yak: { strideWalk: 0.9, strideRun: 2.3, lift: 0.13, headWalk: 0.1, headHunt: 0.32, crouch: 0, tail: 0.3, bounce: 0.1 },
};

export function animateQuadruped(rig: Rig, kind: 'wolf' | 'leopard' | 'bear' | 'yak'): Animator {
  const style = QUAD_STYLE[kind];
  const m = new Motion();
  const [pelvis, spine, chest, neck, head, jaw, tail1, tail2, tail3] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const front = ['pelvis', 'spine', 'chest'];
  const fl = rig.addLeg('foreUL', 'foreLL', 'pawL', front);
  const fr = rig.addLeg('foreUR', 'foreLR', 'pawR', front);
  const hl = rig.addLeg('thighL', 'shinL', 'footL', ['pelvis']);
  const hr = rig.addLeg('thighR', 'shinR', 'footR', ['pelvis']);
  const legLength = fl.l1 + fl.l2;
  const height = rig.data.joints[0].at[1];
  const strideAt = (_speed: number, run: number) => mix(style.strideWalk, style.strideRun, run);
  let graze = 0;

  return {
    update(c, dt) {
      m.read(c, dt, strideAt);
      rig.clearGoals();
      const { wind, strike, go, run, phase } = m;
      const side = c.attackSeq % 2 ? 1 : -1;
      const a = c.age;

      // Gait: a walk with the feet falling one by one, a trot, then a bounding run.
      const stance = mix(0.64, 0.4, run);
      const reach = Math.min(legLength * 0.62, strideAt(m.speed, run) * stance * 0.5);
      const lift = style.lift * mix(1, 1.7, run);
      step(fl, phase, stance, reach, lift, go);
      step(fr, phase + mix(0.5, 0.12, run), stance, reach, lift, go);
      step(hl, phase + mix(0.75, 0.55, run), stance, reach, lift, go);
      step(hr, phase + mix(0.25, 0.65, run), stance, reach, lift, go);
      const beat = phase * TAU;
      rig.gy += Math.sin(beat * 2) * 0.012 * go * (1 - run) + Math.sin(beat - 0.6) * style.bounce * run;
      rig.add(pelvis, Math.sin(beat) * 0.09 * run, Math.sin(beat) * 0.05 * go * (1 - run), Math.sin(beat) * 0.03 * go * (1 - run));
      rig.add(spine, Math.sin(beat + 0.9) * 0.14 * run, 0, 0);
      rig.add(chest, -Math.sin(beat + 0.6) * 0.14 * run, -Math.sin(beat) * 0.05 * go * (1 - run), 0);
      rig.add(neck, Math.sin(beat * (run > 0.5 ? 1 : 2)) * 0.05 * go, 0, 0);

      // Breathing, looking, tail.
      const breath = Math.sin(a * (c.alerted ? 3.4 : 1.7));
      rig.gy += breath * 0.004;
      rig.add(chest, breath * 0.012, 0, 0);
      rig.add(neck, m.lookPitch, m.lookYaw * 0.45, 0);
      rig.add(head, 0, m.lookYaw * 0.55, 0);
      rig.add(tail1, -0.12 * run, Math.sin(a * 1.6 + c.id) * style.tail, 0);
      rig.add(tail2, -0.1 * run, Math.sin(a * 1.6 + c.id - 0.8) * style.tail * 1.1, 0);
      rig.add(tail3, 0, Math.sin(a * 1.6 + c.id - 1.6) * style.tail * 1.2, 0);

      // Turning: the head leads, the spine bends into it, the tail swings out.
      rig.add(spine, 0, m.bend * 0.5, 0);
      rig.add(chest, 0, m.bend * 0.4, -m.bend * 0.25 * (0.4 + run));
      rig.add(neck, 0, m.bend * 0.6, 0);
      rig.add(tail1, 0, -m.bend * 0.9, 0);
      if (!c.alerted && c.state !== 'warn' && kind !== 'yak') {
        // Idle life: nose to the ground, a shake of the head, a listening pause.
        const mood = Math.sin(a * 0.41 + c.id * 2.3);
        const sniff = smooth((mood - 0.25) * 3) * (1 - run);
        rig.add(neck, 0.62 * sniff, Math.sin(a * 1.1) * 0.18 * sniff, 0);
        rig.add(head, 0.22 * sniff + Math.sin(a * 13) * 0.02 * sniff, 0, 0);
        const shake = Math.max(0, Math.sin(a * 0.67 + c.id)) ** 40;
        rig.add(head, 0, 0, Math.sin(a * 34) * 0.22 * shake);
        rig.add(neck, 0, 0, Math.sin(a * 34 - 0.6) * 0.1 * shake);
        const listen = smooth((-mood - 0.6) * 4);
        rig.add(neck, -0.2 * listen, 0, 0);
        rig.add(head, 0.08 * listen, 0, 0.16 * listen * side);
      }
      if (c.state === 'recover' && kind !== 'yak') {
        // Lands heavily and gathers itself.
        const sink = Math.sin(Math.PI * clamp(c.stateTime / Math.max(0.01, c.stateSpan) * 1.6, 0, 1));
        rig.gy -= height * 0.13 * sink;
        rig.add(chest, 0.1 * sink, 0, 0);
        rig.add(jaw, (0.18 + 0.12 * Math.sin(a * 9)) * sink, 0, 0);
      }

      const hunting = c.alerted && kind !== 'yak' ? 1 : 0;
      rig.add(neck, style.headWalk * go * (1 - hunting) + style.headHunt * hunting * (1 - wind), 0, 0);
      rig.add(head, -(style.headWalk * go * (1 - hunting) + style.headHunt * hunting * (1 - wind)) * 0.85, 0, 0);
      rig.gy -= style.crouch * hunting * (1 - run * 0.5);
      if (kind === 'wolf' && c.alerted) {
        // Snarl: bared teeth and a stiff tail.
        rig.add(jaw, 0.16 + 0.05 * Math.sin(a * 11), 0, 0);
        rig.add(tail1, -0.45, 0, 0);
      }
      if (kind === 'leopard' && c.state === 'stalk') {
        rig.gy -= 0.08;
        rig.add(neck, 0.12, 0, 0);
        rig.add(chest, 0.05, Math.sin(beat) * 0.09, 0);
      }

      if (kind === 'wolf' || kind === 'leopard') {
        if (kind === 'wolf' && c.state === 'alert') {
          // Head thrown back: the howl.
          rig.add(neck, -0.75, -m.lookYaw * 0.4, 0);
          rig.add(head, -0.5, -m.lookYaw * 0.4, 0);
          rig.add(jaw, 0.35, 0, 0);
        }
        // Wind-up: sinks onto its haunches, chest to the ground, eyes up.
        const deep = kind === 'leopard' ? 0.2 : 0.17;
        rig.gy -= deep * wind;
        rig.gz -= 0.12 * wind;
        rig.add(pelvis, 0.17 * wind, kind === 'leopard' ? Math.sin(a * 17) * 0.09 * wind : 0, 0);
        rig.add(neck, 0.12 * wind, 0, 0);
        rig.add(head, -0.32 * wind + m.strain * 0.015, 0, 0);
        rig.add(jaw, 0.42 * wind, 0, 0);
        rig.add(tail1, -0.35 * wind, 0, 0);
        fl.dz += 0.12 * wind;
        fr.dz += 0.12 * wind;
        // Leap: stretched out, forelegs reaching, hind legs trailing.
        const air = c.state === 'travel' ? 1 : c.state === 'active' ? 0.55 : 0;
        rig.add(pelvis, (c.state === 'travel' ? -0.28 : 0.1) * strike, 0, 0);
        rig.add(spine, -0.1 * strike, 0, 0);
        rig.add(neck, -0.15 * strike, 0, 0);
        rig.add(head, -0.12 * strike, 0, 0);
        rig.add(jaw, (c.state === 'active' ? 0.1 : 0.75) * strike, 0, 0);
        if (air > 0) {
          rig.free(fl, air, -1.25, 0.35, 0.3);
          rig.free(fr, air, -1.05, 0.2, 0.3);
          rig.free(hl, air, 0.95, 0.15, 0.6);
          rig.free(hr, air, 0.8, 0.25, 0.6);
        }
      } else if (kind === 'bear') {
        // Warning: up on the hind legs, paws hanging, roaring.
        const warn = c.state === 'warn' ? 1 : 0;
        const rear = warn * 1.12 + wind * 0.78;
        rig.add(pelvis, -rear, 0, 0);
        rig.add(spine, -0.12 * warn, 0, 0);
        rig.gy += 0.06 * warn;
        rig.gz -= 0.18 * warn + 0.1 * wind;
        rig.add(neck, 0.42 * warn + 0.3 * wind, 0, 0);
        rig.add(head, 0.42 * warn + 0.25 * wind, 0, 0);
        const roar = warn * (0.5 + 0.5 * Math.sin(a * 2.6));
        rig.add(jaw, 0.55 * roar + 0.6 * wind + (c.alerted ? 0.15 : 0), 0, 0);
        rig.add(head, -0.3 * roar + m.strain * 0.02, 0, 0.05 * Math.sin(a * 5) * roar);
        if (warn > 0) {
          rig.free(fl, 1, -0.75 + Math.sin(a * 2.1) * 0.1, -0.75, 0.6);
          rig.free(fr, 1, -0.6 + Math.sin(a * 2.1 + 1) * 0.1, -0.85, 0.6);
        }
        const strong = side > 0 ? fl : fr;
        const weak = side > 0 ? fr : fl;
        if (wind > 0 && c.state === 'windup') {
          rig.add(chest, 0, 0.35 * side * wind, 0);
          rig.free(strong, 1, -2.75, -0.3, -0.6);
          rig.free(weak, 0.9, -0.7, -0.6, 0.4);
        }
        if (strike > 0) {
          // Comes down with the whole forehand and rakes across.
          rig.add(pelvis, 0.1 * strike, 0, 0);
          rig.add(chest, 0.1 * strike, -0.5 * side * strike, 0);
          rig.add(neck, 0.15 * strike, 0, 0);
          rig.add(jaw, 0.4 * strike, 0, 0);
          rig.gy -= 0.12 * strike;
          rig.gz += 0.2 * strike;
          if (c.state !== 'recover') rig.free(strong, 0.9, -1.05, 0.25, 0.3);
        }
      } else {
        // Yak: grazes most of the time, chewing; lifts its head now and then.
        const calm = c.state === 'idle' && Math.sin(a * 0.31 + c.id * 1.7) > -0.55 ? 1 : 0;
        graze += (calm - graze) * Math.min(1, dt * 2);
        rig.add(neck, 0.62 * graze, -m.lookYaw * 0.3 * graze, 0);
        rig.add(head, 0.3 * graze, Math.sin(a * 0.8) * 0.12 * graze, 0);
        rig.add(jaw, (0.1 + 0.1 * Math.sin(a * 5.2)) * (c.alerted ? 0 : 1), 0, 0);
        // Startled: throws its head up, props and stamps before bolting.
        const stamp = Math.sin(c.stateTime * 15);
        rig.add(pelvis, (-0.42 - 0.08 * stamp) * wind, 0, 0);
        rig.gz -= 0.12 * wind;
        rig.add(neck, -0.5 * wind, 0, 0);
        rig.add(head, 0.15 * wind, 0, 0.28 * Math.sin(c.stateTime * 11) * wind);
        rig.add(jaw, 0.3 * wind, 0, 0);
        if (wind > 0.3) {
          rig.free(fl, wind, -1.0 - 0.35 * stamp, 1.1, 0.5);
          rig.free(fr, wind, -0.7 + 0.35 * stamp, 1.0, 0.5);
          rig.add(tail1, -1.3 * wind, 0, 0);
        }
        if (c.state === 'stampede') {
          // Horns down, tail up.
          rig.add(neck, style.headHunt, -m.lookYaw * 0.45, Math.sin(beat) * 0.06);
          rig.add(head, 0.18, -m.lookYaw * 0.55, 0);
          rig.add(tail1, -1.1, 0, 0);
          m.rate = 14;
        }
      }

      if (m.flinch > 0) {
        rig.add(neck, -0.3 * m.flinch, 0.25 * m.flinch * side, 0);
        rig.add(head, 0.2 * m.flinch, 0, 0.2 * m.flinch * side);
        rig.add(chest, 0, 0.12 * m.flinch * side, 0);
        rig.gy -= 0.05 * m.flinch;
      }
      if (c.state === 'dead') {
        // Folds at the legs and rolls onto its side.
        // Each in its own way: the wolf drops at once, the cat twists, the bear and the yak go down front first.
        const heavy = kind === 'bear' || kind === 'yak';
        const knees = heavy ? smooth(m.dead * 3.4) : 0;
        const fall = heavy ? smooth((m.dead - 0.2) * 2.6) : smooth(m.dead * (kind === 'wolf' ? 3.2 : 2.4));
        m.rate = 12;
        rig.clearGoals();
        rig.add(pelvis, 0.3 * knees * (1 - fall), 0, 0);
        rig.add(neck, 0.3 * knees - (heavy ? 0.5 * Math.sin(Math.PI * clamp(m.dead * 2, 0, 1)) : 0), 0, 0);
        rig.add(jaw, 0.3 * (1 - fall) + 0.14, 0, 0);
        if (kind === 'leopard') {
          rig.add(spine, 0, 0.55 * side * Math.sin(Math.PI * fall), 0);
          rig.add(tail1, -0.7 * Math.sin(Math.PI * fall), 0.6 * side * fall, 0);
        }
        if (kind === 'wolf') rig.add(spine, 0.12 * fall, -0.25 * side * fall, 0);
        rig.gz += heavy ? 0.35 * knees : 0.15 * fall;
        rig.add(pelvis, 0, 0, 1.42 * side * fall);
        rig.gy = -(height - rig.data.joints[0].at[1] * 0.24) * fall;
        rig.add(neck, 0.35 * fall, 0, 0);
        rig.add(head, 0.2 * fall, 0, 0);
        rig.free(fl, fall, -0.35, -0.5, 0.4);
        rig.free(fr, fall, -0.1, -0.7, 0.4);
        rig.free(hl, fall, 0.3, -0.5, 0.4);
        rig.free(hr, fall, 0.05, -0.3, 0.4);
      }
      rig.apply(dt, m.rate);
    },
  };
}

// ---------------------------------------------------------------- yeti and guardian

export function animateBiped(rig: Rig, stone: boolean): Animator {
  const m = new Motion();
  const [pelvis, spine, chest, neck, head, jaw, armL, foreL, handL, armR, foreR, handR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const left = rig.addLeg('thighL', 'shinL', 'footL', ['pelvis']);
  const right = rig.addLeg('thighR', 'shinR', 'footR', ['pelvis']);
  const legLength = left.l1 + left.l2;
  const strideAt = (_speed: number, run: number) => (stone ? 1.25 : mix(1.5, 2.3, run));
  let fresh = true;

  return {
    update(c, dt) {
      m.read(c, dt, strideAt);
      rig.clearGoals();
      const { wind, strike, go, run, phase } = m;
      const a = c.age;
      const beat = phase * TAU;
      const side = c.attackSeq % 2 ? 1 : -1;
      const id = c.attack?.id ?? '';

      if (stone && (c.state === 'dormant' || c.state === 'waking')) {
        sentinel(c, dt);
        return;
      }

      // Heavy shamble: weight rolls from foot to foot, arms swing against the legs.
      const stance = 0.62;
      const reach = Math.min(legLength * 0.45, strideAt(m.speed, run) * stance * 0.5);
      step(left, phase, stance, reach, stone ? 0.12 : 0.2, go);
      step(right, phase + 0.5, stance, reach, stone ? 0.12 : 0.2, go);
      const sway = Math.sin(beat + 0.4) * go;
      rig.gx += sway * (stone ? 0.05 : 0.09);
      rig.gy += -0.05 * go + Math.abs(Math.sin(beat)) * 0.05 * go;
      rig.add(pelvis, 0, Math.sin(beat) * 0.1 * go, -sway * (stone ? 0.05 : 0.07));
      rig.add(spine, (stone ? 0.03 : 0.12) * go + (stone ? 0 : 0.12), -Math.sin(beat) * 0.1 * go, sway * 0.06);
      rig.add(chest, stone ? 0 : 0.1 * run, -Math.sin(beat) * 0.12 * go, 0);
      const swing = Math.sin(beat) * (stone ? 0.22 : 0.42) * go;
      rig.add(armL, swing, 0, stone ? 0.06 : 0.14);
      rig.add(armR, -swing, 0, stone ? -0.06 : -0.14);
      rig.add(foreL, -0.18 - Math.max(0, -swing) * 0.6 - (stone ? 0.15 : 0), 0, 0);
      rig.add(foreR, -0.18 - Math.max(0, swing) * 0.6 - (stone ? 0.15 : 0), 0, 0);

      const breath = stone ? 0 : Math.sin(a * (c.alerted ? 2.6 : 1.4));
      rig.add(chest, breath * 0.03, 0, 0);
      rig.add(armL, 0, 0, breath * 0.025);
      rig.add(armR, 0, 0, -breath * 0.025);
      rig.gy += breath * 0.01;
      rig.add(neck, m.lookPitch * (stone ? 0 : 1) - (stone ? 0 : 0.16), m.lookYaw * 0.4, 0);
      rig.add(head, 0, m.lookYaw * 0.5, 0);
      if (!stone) rig.add(jaw, 0.06 + breath * 0.03 + (c.alerted ? 0.12 : 0), 0, 0);

      if (c.state === 'alert' && !stone) {
        // Drawn up to full height, arms wide, roaring.
        const t = smooth(c.stateTime * 3);
        const shake = Math.sin(a * 31) * 0.025;
        rig.gy += 0.05 * t;
        rig.add(spine, -0.28 * t, 0, 0);
        rig.add(chest, -0.25 * t + shake, 0, 0);
        rig.add(neck, -0.2 * t, 0, 0);
        rig.add(head, -0.15 * t, -m.lookYaw * 0.3, shake);
        rig.add(jaw, 0.6 * t, 0, 0);
        rig.add(armL, -0.35 * t, 0, 0.95 * t);
        rig.add(armR, -0.35 * t, 0, -0.95 * t);
        rig.add(foreL, -0.75 * t, 0, 0);
        rig.add(foreR, -0.75 * t, 0, 0);
        m.rate = 12;
      }

      if (!stone && c.phase > 0 && c.state !== 'dead') {
        // Wounded and furious: lower, heaving, arms spread.
        const fury = c.phase * 0.5;
        const heave = Math.sin(a * 5.2) * 0.03 * fury;
        rig.gy -= 0.07 * fury;
        rig.add(spine, 0.14 * fury + heave, 0, 0);
        rig.add(neck, -0.14 * fury, 0, 0);
        rig.add(armL, 0, 0, 0.16 * fury);
        rig.add(armR, 0, 0, -0.16 * fury);
        rig.add(jaw, 0.16 * fury, 0, 0);
      }
      if (c.state === 'recover' && !stone) {
        // Spent for a moment: head down, leaning on its knuckles.
        const spent = Math.sin(Math.PI * clamp(c.stateTime / c.stateSpan, 0, 1));
        rig.gy -= 0.1 * spent;
        rig.add(spine, 0.22 * spent, 0, 0);
        rig.add(neck, 0.2 * spent, 0, 0);
        rig.add(chest, Math.sin(a * 7) * 0.05 * spent, 0, 0);
      }
      const strong = side > 0 ? armL : armR;
      const strongFore = side > 0 ? foreL : foreR;
      const strongHand = side > 0 ? handL : handR;
      const weak = side > 0 ? armR : armL;
      const weakFore = side > 0 ? foreR : foreL;
      if (id === 'swing') {
        // One arm drawn far out and back, then swept across the front.
        rig.add(spine, 0.05 * wind + 0.18 * strike, (0.45 * wind - 0.4 * strike) * side, 0);
        rig.add(chest, -0.1 * wind + 0.2 * strike, (0.65 * wind - 0.75 * strike) * side, 0.14 * side * wind);
        rig.add(strong, -0.75 * wind - 1.35 * strike, 0, (1.5 * wind + 0.3 * strike) * side);
        rig.add(strongFore, -0.55 * wind + 0.1 * strike, 0, 0);
        rig.add(strongHand, 0.3 * wind - 0.4 * strike, 0, 0);
        rig.add(weak, -0.7 * wind + 0.5 * strike, 0, -0.3 * side * wind);
        rig.add(weakFore, -0.6 * wind, 0, 0);
        rig.add(neck, 0, -0.5 * side * wind + 0.4 * side * strike, 0);
        rig.add(jaw, 0.35 * wind + 0.55 * strike, 0, 0);
        rig.gy -= 0.1 * wind + 0.16 * strike;
        (side > 0 ? left : right).dz += 0.35 * strike;
        (side > 0 ? right : left).dz -= 0.25 * strike;
        rig.add(strong, m.strain * 0.02, 0, 0);
      } else if (id === 'slam') {
        // Both fists high over the head, then the whole body behind them.
        rig.gy += 0.1 * wind - 0.4 * strike;
        rig.gz -= 0.15 * strike;
        rig.add(spine, -0.22 * wind + 0.5 * strike, 0, 0);
        rig.add(chest, -0.25 * wind + 0.6 * strike, 0, 0);
        rig.add(neck, 0.1 * wind - 0.55 * strike, 0, 0);
        rig.add(armL, -2.75 * wind - 1.35 * strike + m.strain * 0.03, 0, -0.12 * wind - 0.25 * strike);
        rig.add(armR, -2.75 * wind - 1.35 * strike + m.strain * 0.03, 0, 0.12 * wind + 0.25 * strike);
        rig.add(foreL, -0.35 * wind + 0.12 * strike, 0, 0);
        rig.add(foreR, -0.35 * wind + 0.12 * strike, 0, 0);
        rig.add(jaw, 0.5 * wind + 0.5 * strike, 0, 0);
        left.dz += 0.12 * strike;
        right.dz -= 0.12 * strike;
      } else if (id === 'leapSlam') {
        // Coils down on its haunches, launches with both fists high, lands behind them.
        const air = c.state === 'travel' ? 1 : 0;
        const up = Math.max(air * (1 - 0.35 * strike), wind * 0.35);
        const down = c.state === 'travel' ? 0 : strike;
        rig.gy -= 0.42 * wind * (1 - air) + 0.45 * down;
        rig.gz -= 0.2 * wind * (1 - air);
        rig.add(spine, 0.5 * wind * (1 - air) - 0.25 * air + 0.55 * down, 0, 0);
        rig.add(chest, 0.3 * wind * (1 - air) - 0.3 * air + 0.6 * down, 0, 0);
        rig.add(neck, -0.6 * wind * (1 - air) - 0.5 * down, 0, 0);
        rig.add(armL, (0.7 * (1 - air) - 2.9 * air) * up * 1.4 - 1.35 * down + m.strain * 0.03, 0, 0.35 * wind * (1 - air) - 0.2 * down);
        rig.add(armR, (0.7 * (1 - air) - 2.9 * air) * up * 1.4 - 1.35 * down + m.strain * 0.03, 0, -0.35 * wind * (1 - air) + 0.2 * down);
        rig.add(foreL, -0.4 * up, 0, 0);
        rig.add(foreR, -0.4 * up, 0, 0);
        rig.add(jaw, 0.35 * wind + 0.6 * strike, 0, 0);
        if (air > 0) {
          rig.free(left, 1, -0.7, 1.1, 0.4);
          rig.free(right, 1, 0.25, 0.9, 0.5);
        }
      } else if (id === 'roar') {
        // Fills its chest with its arms drawn back, then lets go with its whole body.
        const shake = Math.sin(a * 37) * 0.03 * strike;
        rig.gy += 0.06 * wind - 0.14 * strike;
        rig.add(spine, -0.3 * wind + 0.35 * strike, 0, 0);
        rig.add(chest, -0.3 * wind + 0.2 * strike + shake, 0, 0);
        rig.add(neck, -0.3 * wind - 0.45 * strike, 0, 0);
        rig.add(head, -0.1 * wind + shake, 0, shake * 1.5);
        rig.add(jaw, 0.15 * wind + 0.85 * strike, 0, 0);
        rig.add(armL, 0.55 * wind + 0.25 * strike, 0, 0.35 * wind + 0.95 * strike);
        rig.add(armR, 0.55 * wind + 0.25 * strike, 0, -0.35 * wind - 0.95 * strike);
        rig.add(foreL, -0.7 * wind - 0.5 * strike, 0, 0);
        rig.add(foreR, -0.7 * wind - 0.5 * strike, 0, 0);
        left.dz += 0.2 * strike;
        right.dz -= 0.2 * strike;
      } else if (id === 'boulder' || id === 'volley') {
        // Tears a block from the ice, hoists it, hurls it.
        const t = c.state === 'windup' ? c.stateTime / c.stateSpan : 1;
        const scoop = c.state === 'windup' ? 1 - smooth((t - 0.25) / 0.3) : 0;
        const hoist = c.state === 'windup' ? smooth((t - 0.25) / 0.35) : 0;
        rig.gy -= 0.45 * scoop * wind + 0.12 * strike;
        rig.add(spine, 0.45 * scoop * wind - 0.2 * hoist + 0.25 * strike, 0, 0);
        rig.add(chest, 0.4 * scoop * wind - 0.22 * hoist + 0.35 * strike, 0, 0);
        const arms = -0.75 * scoop * wind - 2.65 * hoist - 1.25 * strike;
        rig.add(armL, arms, 0, -0.12);
        rig.add(armR, arms, 0, 0.12);
        rig.add(foreL, -0.4 * hoist, 0, 0);
        rig.add(foreR, -0.4 * hoist, 0, 0);
        rig.add(jaw, 0.35 * hoist + 0.5 * strike, 0, 0);
        rig.add(neck, -0.35 * scoop * wind, 0, 0);
      } else if (id === 'fist') {
        // A stone fist lifted overhead, then dropped like a hammer.
        rig.add(spine, -0.08 * wind + 0.18 * strike, 0.18 * side * wind, 0);
        rig.add(chest, -0.18 * wind + 0.42 * strike, (0.4 * wind - 0.4 * strike) * side, 0);
        rig.add(strong, -2.75 * wind - 0.95 * strike, 0, 0.12 * side);
        rig.add(strongFore, -0.55 * wind + 0.3 * strike, 0, 0);
        rig.add(weak, 0.15 * wind + 0.35 * strike, 0, -0.18 * side);
        rig.add(head, 0.12 * strike, -0.2 * side * wind, 0);
        rig.gy += 0.03 * wind - 0.2 * strike;
        (side > 0 ? left : right).dz += 0.3 * strike;
        (side > 0 ? right : left).dz -= 0.2 * strike;
      }

      if (m.flinch > 0) {
        const f = m.flinch * (stone ? 0.5 : 1);
        rig.add(chest, -0.18 * f, 0.22 * f * side, 0);
        rig.add(head, 0.15 * f, 0, 0.16 * f * side);
        rig.gy -= 0.05 * f;
      }
      if (c.state === 'dead') {
        const knees = smooth(m.dead * 2.6);
        const fall = smooth((m.dead - 0.28) * 2.6);
        rig.clearGoals();
        m.rate = stone ? 9 : 11;
        const hip = rig.data.joints[0].at[1];
        rig.gy = -hip * 0.42 * knees - hip * 0.34 * fall;
        rig.add(pelvis, 0.15 * knees + (stone ? 0.5 : 1.15) * fall, 0, (stone ? 0.35 : 0.12) * side * fall);
        rig.add(spine, 0.2 * knees + (stone ? 0.55 : 0.05) * fall, 0, 0);
        rig.add(chest, 0.2 * knees + (stone ? 0.5 : 0) * fall, 0.2 * side * fall, 0);
        rig.add(neck, 0.4 * knees - (stone ? 0 : 0.5) * fall, 0, 0);
        rig.add(armL, -0.5 * knees - 0.7 * fall, 0, (0.25 + 0.5 * fall) * knees);
        rig.add(armR, -0.4 * knees - 0.9 * fall, 0, (-0.25 - 0.5 * fall) * knees);
        rig.add(foreL, -0.5 * knees, 0, 0);
        rig.add(foreR, -0.7 * knees, 0, 0);
        left.dz -= 0.35 * knees;
        right.dz -= 0.25 * knees;
        left.toe += 0.9 * knees;
        right.toe += 0.9 * knees;
      }
      rig.apply(dt, m.rate);
    },
  };

  /** The guardian before it wakes: a carved figure, standing watch or down on one knee. */
  function sentinel(c: Creature, dt: number): void {
    const wake = c.state === 'waking' ? smooth(c.stateTime / c.stateSpan) : 0;
    const still = 1 - wake;
    const kneeling = c.id % 2 === 0;
    if (kneeling) {
      rig.gy = -0.36 * still;
      left.dz = 0.34 * still;
      right.dz = -0.3 * still;
      right.toe = 0.8 * still;
      rig.add(spine, 0.2 * still, 0, 0);
      rig.add(head, 0.35 * still, 0, 0);
      rig.add(armL, -0.75 * still, 0, 0);
      rig.add(foreL, -0.75 * still, 0, 0);
      rig.add(armR, -0.18 * still, 0, -0.05);
      rig.add(foreR, 0.02, 0, 0);
    } else {
      rig.add(armL, -0.5 * still, 0, -0.18 * still);
      rig.add(armR, -0.5 * still, 0, 0.18 * still);
      rig.add(foreL, -1.35 * still, 0, -0.75 * still);
      rig.add(foreR, -1.35 * still, 0, 0.75 * still);
      rig.add(head, 0.12 * still, 0, 0);
    }
    if (wake > 0) {
      // Shudders as it breaks loose.
      const shake = Math.sin(c.stateTime * 47) * (1 - wake) * 0.05;
      rig.add(chest, shake, shake * 0.8, 0);
      rig.add(head, -0.25 * Math.sin(Math.PI * wake), shake * 2, 0);
      rig.add(spine, -0.12 * Math.sin(Math.PI * wake), 0, 0);
    }
    rig.apply(dt, fresh ? 1e4 : 14);
    fresh = false;
  }
}

// ---------------------------------------------------------------- frost wraith

export function animateWraith(rig: Rig): Animator {
  const m = new Motion();
  const [root, spine, chest, head, armL, foreL, handL, armR, foreR, handR, veil1, veil2, veil3] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  let trail = 0;
  let sway = 0;
  let last = 0;
  return {
    update(c, dt) {
      m.read(c, dt, () => 1);
      rig.clearGoals();
      const { wind, strike } = m;
      const a = c.age;
      // Speed along the facing direction bends the veil; turning drags it sideways.
      const pace = c.state === 'travel' ? 7 : c.speed;
      trail += (clamp(pace * 0.13, 0, 0.85) - trail) * Math.min(1, dt * 4);
      const turn = wrapAngle(c.heading - last) / Math.max(dt, 1e-3);
      last = c.heading;
      sway += (clamp(-turn * 0.16, -0.5, 0.5) - sway) * Math.min(1, dt * 5);
      rig.gy = Math.sin(a * 1.5) * 0.09 + 0.05;
      rig.gx = Math.sin(a * 0.9) * 0.05;
      rig.add(root, trail * 0.35, 0, sway * 0.3);
      rig.add(spine, 0.05 + trail * 0.15, Math.sin(a * 0.8) * 0.08, 0);
      rig.add(chest, 0.08, Math.sin(a * 0.8 + 0.6) * 0.08, 0);
      rig.add(head, 0.05 - trail * 0.3, m.lookYaw * 0.6, Math.sin(a * 0.7) * 0.12);
      rig.add(veil1, trail * 0.35 + Math.sin(a * 2.1) * 0.07, sway * 0.4, sway * 0.5 + Math.sin(a * 1.3) * 0.06);
      rig.add(veil2, trail * 0.45 + Math.sin(a * 2.1 - 0.9) * 0.11, 0, sway * 0.6 + Math.sin(a * 1.3 - 0.8) * 0.09);
      rig.add(veil3, trail * 0.5 + Math.sin(a * 2.1 - 1.8) * 0.16, 0, sway * 0.7 + Math.sin(a * 1.3 - 1.6) * 0.12);
      const reach = c.alerted ? 1 : 0;
      const calm = 1 - Math.max(wind, strike);
      const drift = Math.sin(a * 1.2) * 0.12;
      rig.add(armL, (-0.35 - 0.35 * reach + drift) * calm, 0, 0.25);
      rig.add(armR, (-0.35 - 0.35 * reach - drift) * calm, 0, -0.25);
      rig.add(foreL, -0.55 * calm, 0, 0);
      rig.add(foreR, -0.55 * calm, 0, 0);
      rig.add(handL, 0.35 * calm + Math.sin(a * 3) * 0.08, 0, 0);
      rig.add(handR, 0.35 * calm + Math.sin(a * 3 + 1) * 0.08, 0, 0);

      // Rises and spreads its arms, then streams forward with both claws.
      rig.gy += 0.3 * wind;
      rig.gz -= 0.2 * wind;
      rig.add(spine, -0.28 * wind + 0.4 * strike, 0, 0);
      rig.add(chest, -0.2 * wind + 0.3 * strike, 0, 0);
      rig.add(head, 0.3 * wind - 0.55 * strike, 0, 0);
      rig.add(armL, -1.1 * wind - 1.95 * strike, 0, (1.35 + m.strain * 0.02) * wind - 0.1 * strike);
      rig.add(armR, -1.1 * wind - 1.95 * strike, 0, (-1.35 - m.strain * 0.02) * wind + 0.1 * strike);
      rig.add(foreL, -0.7 * wind - 0.05 * strike, 0, 0);
      rig.add(foreR, -0.7 * wind - 0.05 * strike, 0, 0);
      rig.add(handL, -0.6 * wind - 0.4 * strike, 0, 0);
      rig.add(handR, -0.6 * wind - 0.4 * strike, 0, 0);
      if (m.flinch > 0) {
        rig.add(chest, -0.35 * m.flinch, 0.3 * m.flinch, 0);
        rig.add(head, -0.3 * m.flinch, 0, 0.25 * m.flinch);
      }
      if (c.state === 'dead') {
        rig.gy = 0.7 * m.dead;
        rig.add(spine, -0.5 * m.dead, 0, 0);
        rig.add(head, -0.6 * m.dead, 0, 0);
        rig.add(armL, -1.6 * m.dead, 0, 1.2 * m.dead);
        rig.add(armR, -1.6 * m.dead, 0, -1.2 * m.dead);
        m.rate = 8;
      }
      rig.apply(dt, m.rate);
    },
  };
}

// ---------------------------------------------------------------- ice crawler

export function animateCrawler(rig: Rig): Animator {
  const m = new Motion();
  const body = rig.joint('body');
  const rear = rig.joint('rear');
  const head = rig.joint('head');
  const fangL = rig.joint('fangL');
  const fangR = rig.joint('fangR');
  const legs: { hip: number; knee: number; s: number; pair: number; offset: number }[] = [];
  for (let i = 0; i < 4; i++) {
    legs.push({ hip: rig.joint(`hip${i}L`), knee: rig.joint(`knee${i}L`), s: 1, pair: i, offset: (i % 2) * 0.5 });
    legs.push({ hip: rig.joint(`hip${i}R`), knee: rig.joint(`knee${i}R`), s: -1, pair: i, offset: ((i + 1) % 2) * 0.5 });
  }
  return {
    update(c, dt) {
      m.read(c, dt, () => 0.62);
      rig.clearGoals();
      const { wind, strike, go, phase } = m;
      const a = c.age;
      const beat = phase * TAU;
      rig.gy = Math.sin(a * 2.2) * 0.008 - 0.05 * (1 - go) * (c.alerted ? 0 : 1) + Math.sin(beat * 2) * 0.012 * go;
      rig.add(body, 0, Math.sin(beat) * 0.06 * go, Math.sin(beat) * 0.05 * go);
      rig.add(rear, 0.1 + Math.sin(a * 2.2) * 0.05 - 0.25 * wind, -Math.sin(beat) * 0.12 * go, 0);
      rig.add(head, m.lookPitch, m.lookYaw * 0.5, Math.sin(a * 9) * 0.03 * (c.alerted ? 1 : 0));
      const chatter = (c.alerted ? 0.12 : 0.03) * Math.sin(a * 24);
      rig.add(fangL, 0, 0.1 + chatter + 0.65 * wind - 0.35 * strike, 0);
      rig.add(fangR, 0, -0.1 - chatter - 0.65 * wind + 0.35 * strike, 0);
      // Rears up with the front legs raised, then flings itself.
      rig.add(body, -0.55 * wind - 0.25 * strike * (c.state === 'travel' ? 1 : 0), 0, 0);
      rig.gy += -0.06 * wind;
      rig.gz -= 0.08 * wind;
      for (const leg of legs) {
        const p = phase + leg.offset - Math.floor(phase + leg.offset);
        const swinging = p > 0.55;
        const u = swinging ? (p - 0.55) / 0.45 : p / 0.55;
        const sweep = (swinging ? mix(-1, 1, smooth(u)) : mix(1, -1, u)) * 0.4 * go;
        const up = swinging ? Math.sin(Math.PI * u) * 0.4 * go : 0;
        const twitch = c.alerted ? 0 : Math.max(0, Math.sin(a * 1.3 + leg.pair * 1.9 + leg.s)) ** 24 * 0.25;
        rig.add(leg.hip, 0, -sweep * leg.s, (up + twitch) * leg.s);
        rig.add(leg.knee, 0, 0, -up * 0.5 * leg.s);
        if (leg.pair === 0) {
          const beatUp = Math.sin(c.stateTime * 22 + leg.s) * 0.12;
          rig.add(leg.hip, 0, -0.35 * wind * leg.s, (1.0 + beatUp) * wind * leg.s);
          rig.add(leg.knee, 0, 0, 0.5 * wind * leg.s);
        } else rig.add(leg.hip, 0, 0, 0.18 * wind * leg.s);
        if (c.state === 'travel') {
          rig.add(leg.hip, 0, (leg.pair < 2 ? -0.5 : 0.5) * leg.s, 0.35 * leg.s);
          rig.add(leg.knee, 0, 0, 0.6 * leg.s);
        }
        if (c.state === 'dead') {
          rig.add(leg.hip, 0, 0, 0.7 * leg.s);
          rig.add(leg.knee, 0, 0, -1.5 * leg.s);
        }
      }
      if (m.flinch > 0) {
        rig.add(body, -0.25 * m.flinch, 0.2 * m.flinch, 0.2 * m.flinch);
        rig.gy -= 0.05 * m.flinch;
      }
      if (c.state === 'dead') {
        rig.add(body, 0, 0, 2.6 * smooth(m.dead * 2));
        rig.gy = -0.12;
      }
      rig.apply(dt, Math.max(m.rate, 20));
    },
  };
}
