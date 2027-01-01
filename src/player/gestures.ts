/**
 * The two longer gestures from the wardrobe, the warm-up dance and the snowball, as rows of
 * keys: where the body leans, where the hands are, where each boot stands. The arms are solved
 * from the hand positions, so hands meet and keep clear of the body on every build; boots stay
 * where they were put until they are lifted. Nothing is allocated while playing.
 */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import * as P from './pose';
import { JOINT } from './skeleton';

const TAU = Math.PI * 2;
const UPPER = JOINT.shoulderY - JOINT.elbowY;
const FORE = JOINT.elbowY - JOINT.wristY;

/** Seconds in one round of the dance, and how many rounds one showing has. */
export const DANCE = { loop: 3.6, rounds: 2 } as const;
/** Moments of the snowball in seconds: snow in the hand, both hands round it, out of the hand, over. */
export const SNOWBALL = { scoop: 0.72, scooped: 1.02, joined: 1.4, parted: 2.1, release: 2.86, end: 4.5, turn: 1.95 } as const;

/** Rows of [time, values...]. */
type Keys = readonly (readonly number[])[];

const at = new Float32Array(16);

/** A smooth curve through the keys (Hermite, slopes from the neighbours). With `loop` the last key meets the first. */
function follow(keys: Keys, t: number, loop: number): Float32Array {
  const n = keys.length;
  let i = 0;
  while (i < n - 2 && t >= keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1];
  const before = i > 0 ? keys[i - 1] : loop ? keys[n - 2] : a;
  const after = i < n - 2 ? keys[i + 2] : loop ? keys[1] : b;
  const t0 = i > 0 || !loop ? before[0] : before[0] - loop;
  const t3 = i < n - 2 || !loop ? after[0] : after[0] + loop;
  const h = b[0] - a[0];
  const s = clamp((t - a[0]) / h, 0, 1), s2 = s * s, s3 = s2 * s;
  for (let k = 1; k < a.length; k++) {
    // Flat at turning points: a held pose must not overshoot.
    const slope = b[k] - a[k];
    const ma = (a[k] - before[k]) * slope > 0 ? ((b[k] - before[k]) / (b[0] - t0)) * h : 0;
    const mb = (after[k] - b[k]) * slope > 0 ? ((after[k] - a[k]) / (t3 - a[0])) * h : 0;
    at[k - 1] = (2 * s3 - 3 * s2 + 1) * a[k] + (s3 - 2 * s2 + s) * ma + (3 * s2 - 2 * s3) * b[k] + (s3 - s2) * mb;
  }
  return at;
}

const dir = new THREE.Vector3();
const pole = new THREE.Vector3();
const across = new THREE.Vector3();
const basis = new THREE.Matrix4();
const q = new THREE.Quaternion();
const bend = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const e = new THREE.Euler();

/**
 * Puts a wrist at a point measured from its own shoulder in the frame of the chest: x outwards,
 * y up, z forward. The elbow points towards (ex, ey, ez).
 */
function reach(p: P.Pose, side: 1 | -1, x: number, y: number, z: number, ex: number, ey: number, ez: number): void {
  const far = clamp(Math.hypot(x, y, z), 0.12, (UPPER + FORE) * 0.995);
  dir.set(x, y, z).normalize();
  // The bones rest pointing down and bend forward: local z looks away from the elbow.
  pole.set(-ex, -ey, -ez).addScaledVector(dir, -(-ex * dir.x - ey * dir.y - ez * dir.z)).normalize();
  dir.negate();
  across.crossVectors(dir, pole);
  basis.makeBasis(across, dir, pole);
  const a = Math.acos(clamp((UPPER * UPPER + far * far - FORE * FORE) / (2 * UPPER * far), -1, 1));
  const k = Math.PI - Math.acos(clamp((UPPER * UPPER + FORE * FORE - far * far) / (2 * UPPER * FORE), -1, 1));
  e.setFromQuaternion(q.setFromRotationMatrix(basis).multiply(bend.setFromAxisAngle(X, a)));
  const u = side > 0 ? P.J.uArmL : P.J.uArmR;
  p[u] = e.x;
  p[u + 1] = e.y * side;
  p[u + 2] = e.z * side;
  p[u + 3] = -k;
  p[u + 4] = p[u + 5] = 0;
}

/** Reads rows of wrist x, y, z, elbow x, y, z, wrist bend, roll, grip. */
function arm(p: P.Pose, side: 1 | -1, keys: Keys, t: number, loop: number, inwards: number): void {
  const k = follow(keys, t, loop);
  const hand = side > 0 ? P.J.handL : P.J.handR;
  const bendBy = k[6], roll = k[7];
  p[side > 0 ? P.GRIP_L : P.GRIP_R] = clamp(k[8], 0, 1);
  // Measured from the middle of the body when `inwards` is set, so hands meet on narrow and broad climbers alike.
  reach(p, side, k[0] - inwards, k[1], k[2], k[3], k[4], k[5]);
  p[hand] = bendBy;
  p[hand + 1] = roll * side;
  p[hand + 2] = 0;
}

/** Rows of hip x, y, z; hips pitch, yaw, roll; spine pitch, yaw, roll; chest pitch, yaw, roll; head pitch, yaw, roll. */
function body(p: P.Pose, keys: Keys, t: number, loop: number): void {
  const k = follow(keys, t, loop);
  for (let i = 0; i < 3; i++) {
    p[P.HIP + i] = k[i];
    p[P.J.hips + i] = k[3 + i];
    p[P.J.spine + i] = k[6 + i];
    p[P.J.chest + i] = k[9 + i];
    p[P.J.head + i] = k[12 + i];
  }
}

/** Steps of one boot: lifted at, set down at, then where: x, z, which way it points, how high it is lifted. The first row is where it starts. */
type Steps = readonly (readonly [number, number, number, number, number, number])[];

/** A boot stays on its spot of the ground while the body, turned by `yaw`, moves over it. */
function boot(p: P.Pose, side: 1 | -1, steps: Steps, t: number, yaw: number): void {
  let i = 0;
  while (i < steps.length - 1 && t >= steps[i + 1][0]) i++;
  const to = steps[i], from = steps[Math.max(0, i - 1)];
  const s = i === 0 ? 1 : clamp((t - to[0]) / (to[1] - to[0]), 0, 1);
  // Up quickly, across, and down with some weight.
  const k = smoothstep(0, 1, s), up = Math.sin(Math.PI * Math.pow(s, 0.85));
  const x = lerp(from[2], to[2], k), z = lerp(from[3], to[3], k);
  const c = Math.cos(yaw), n = Math.sin(yaw);
  const f = side > 0 ? P.FOOT_L : P.FOOT_R;
  p[f] = c * x - n * z;
  p[f + 1] = JOINT.ankleY + to[5] * up;
  p[f + 2] = n * x + c * z;
  p[f + 3] = to[5] * up * 3.5 * (1 - s);
  p[f + 4] = lerp(from[4], to[4], k) - yaw;
  p[f + 5] = 0.13 * side;
}

/** Where the boots stand at rest (see `stand`). */
const HOME_L = [0.115, 0.01, 0.16] as const;
const HOME_R = [-0.115, -0.03, -0.2] as const;

const planted = (home: readonly number[], yaw: number, dx = 0): [number, number, number] =>
  [Math.cos(yaw) * home[0] + Math.sin(yaw) * home[1] + dx, Math.cos(yaw) * home[1] - Math.sin(yaw) * home[0], home[2] + yaw];

// ---- The dance: eight beats. Two steps to each side with a stamp, then once round on small steps, and a clap. ----

const BEATS = 8;
const TURN = [4, 7.2] as const;
const PATTER = 0.4;

function danceSteps(home: readonly number[], first: number, side: (x: number) => Steps[number][], last: Steps): Steps {
  const rows: Steps[number][] = [[0, 0, home[0], home[1], home[2], 0], ...side(home[0])];
  // Small steps round: each boot lands where the body will be facing when it is half way over it.
  for (let k = first; k < 8; k += 2) {
    const yaw = k >= 6 ? TAU : TAU * turned(TURN[0] + (k + 1.9) * PATTER);
    const [x, z, w] = planted(home, yaw);
    rows.push([TURN[0] + k * PATTER, TURN[0] + (k + 1) * PATTER, x, z, w, 0.035]);
  }
  for (const row of last) rows.push([row[0], row[1], row[2], row[3], row[4] + TAU, row[5]]);
  return rows;
}
function turned(beat: number): number {
  const s = clamp((beat - TURN[0]) / (TURN[1] - TURN[0]), 0, 1);
  return lerp(s, smoothstep(0, 1, s), 0.55);
}

const SIDE_L = (x: number): Steps[number][] => [[0.05, 0.7, x + 0.12, 0.03, 0.24, 0.045], [3, 3.6, x, 0.01, 0.16, 0.055]];
const SIDE_R = (x: number): Steps[number][] => [[1, 1.6, x + 0.1, 0.0, -0.16, 0.055], [2.05, 2.7, x, HOME_R[1], HOME_R[2], 0.045]];
const DANCE_L = danceSteps(HOME_L, 0, SIDE_L, []);
const DANCE_R = danceSteps(HOME_R, 1, SIDE_R, [[7.3, 7.75, HOME_R[0], HOME_R[1], HOME_R[2], 0.05]]);
const again = (rows: readonly Steps[number][]): Steps => rows.map(([a, b, ...rest]) => [a + 4, b + 4, ...rest] as unknown as Steps[number]);
// With "Reduce motion" the side steps come twice and nobody spins.
const CALM_L: Steps = [[0, 0, ...HOME_L, 0], ...SIDE_L(HOME_L[0]), ...again(SIDE_L(HOME_L[0]))];
const CALM_R: Steps = [[0, 0, ...HOME_R, 0], ...SIDE_R(HOME_R[0]), ...again(SIDE_R(HOME_R[0]))];

const SWAY: Keys = [
  [0, 0, -0.04, 0, 0.02, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
  [0.8, 0.11, -0.045, 0.01, 0.03, 0.16, -0.06, 0.02, 0.06, 0.05, -0.05, 0.1, 0.07, -0.05, -0.12, 0.1],
  [1.6, 0.1, -0.06, 0.01, 0.05, 0.2, -0.05, 0.05, 0.1, 0.04, -0.02, 0.16, 0.05, 0.06, -0.2, 0.06],
  [2.0, 0.05, -0.035, 0, 0.02, 0.05, -0.01, 0.02, 0.02, 0, -0.04, 0.02, 0, 0, 0, 0],
  [2.8, -0.05, -0.045, 0.01, 0.03, -0.16, 0.06, 0.02, -0.06, -0.05, -0.05, -0.1, -0.07, -0.05, 0.12, -0.1],
  [3.6, -0.035, -0.06, 0.01, 0.05, -0.2, 0.05, 0.05, -0.1, -0.04, -0.02, -0.16, -0.05, 0.06, 0.2, -0.06],
  [4.0, 0, -0.04, 0, 0.02, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
];
const ROUND: Keys = [
  [4, 0, -0.04, 0, 0.02, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
  [5.0, 0, -0.05, 0, 0.0, 0.05, -0.03, 0.0, 0.08, -0.05, -0.08, 0.1, -0.03, -0.08, 0.15, 0.06],
  [6.4, 0, -0.05, 0, 0.0, 0.05, 0.03, 0.0, 0.05, 0.04, -0.08, 0.06, 0.03, -0.08, 0.1, -0.05],
  [7.2, 0, -0.035, 0, 0.02, 0, 0, 0.0, 0, 0, -0.06, 0, 0, -0.02, 0, 0],
  [7.7, 0.02, -0.075, 0, 0.06, 0, 0, 0.07, 0, 0, 0.02, 0, 0, 0.08, 0, 0.05],
  [8, 0, -0.04, 0, 0.02, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
];

// One arm high, the other swinging low across; then the other way about. Same table for both sides, four beats apart in the calm one.
const HIGH = [0.2, 0.43, 0.13, 1, 0.1, -0.35, 0.1, 0.5, 0.15] as const;
const LOW = [0.03, -0.3, 0.3, 0.8, -0.3, -0.7, 0.1, 0.1, 0.25] as const;
const WIDE = [0.38, -0.02, 0.24, 0.5, -0.9, -0.3, 0.1, 0.1, 0.1] as const;
const SAIL = [0.43, 0.2, 0.1, 0.3, -0.9, -0.3, -0.3, 0.3, 0.05] as const;
const row = (t: number, r: readonly number[], dx = 0, dy = 0, dz = 0): number[] => [t, r[0] + dx, r[1] + dy, r[2] + dz, ...r.slice(3)];
const REST = [0.1, -0.44, 0.13, 0.6, -0.2, -0.8, 0, 0.1, 0.25] as const;
const HIGH_FIRST: number[][] = [row(0, WIDE), row(0.8, HIGH), row(1.2, HIGH, 0.02, -0.04, 0), row(1.6, HIGH, -0.01, 0.01, 0), row(2.05, WIDE), row(2.8, LOW), row(3.2, LOW, 0.05, 0.03, -0.02), row(3.6, LOW, -0.01, 0, 0.01), row(4, WIDE)];
const LOW_FIRST: number[][] = [row(0, WIDE), row(0.8, LOW), row(1.2, LOW, 0.05, 0.03, -0.02), row(1.6, LOW, -0.01, 0, 0.01), row(2.05, WIDE), row(2.8, HIGH), row(3.2, HIGH, 0.02, -0.04, 0), row(3.6, HIGH, -0.01, 0.01, 0), row(4, WIDE)];
const ROUND_ARMS: number[][] = [row(4, WIDE), row(4.7, SAIL), row(5.5, SAIL, 0, -0.07), row(6.3, SAIL, 0, 0.03), row(7.05, SAIL, -0.06, -0.06, 0.1)];
/** The clap: measured from the shoulders of a middling climber and corrected for the real ones. */
const CLAP = [-0.128, -0.1, 0.34, 0.8, -0.6, 0, -0.1, 0, 0.05] as const;
const MIDDLING = 0.18;
const CLAP_ARMS: number[][] = [row(7.05, SAIL, -0.06, -0.06, 0.1), row(7.45, CLAP, 0.16, 0.02, 0), row(7.68, CLAP), row(8, WIDE)];

/** `t` seconds into the dance; it repeats every `DANCE.loop`. */
export function dance(p: P.Pose, t: number, calm: boolean, shoulder: number): void {
  P.stand(p);
  const beat = (((t / DANCE.loop) % 1) * BEATS);
  const round = beat >= 4 && !calm;
  const b = calm ? beat % 4 : beat;
  body(p, round ? ROUND : SWAY, b, round ? 0 : 4);
  const size = calm ? 0.7 : 1;
  if (calm) for (let i = P.J.hips; i < P.J.uArmL; i++) p[i] *= size;
  // Down on every beat, up between.
  p[P.HIP + 1] += -0.016 * size * (0.5 + 0.5 * Math.cos(beat * TAU));
  const clap = round && beat >= 7.05;
  const narrow = clap ? (shoulder - MIDDLING) * smoothstep(7.05, 7.45, beat) * smoothstep(8, 7.7, beat) : 0;
  arm(p, 1, clap ? CLAP_ARMS : round ? ROUND_ARMS : HIGH_FIRST, b, round ? 0 : 4, narrow);
  arm(p, -1, clap ? CLAP_ARMS : round ? ROUND_ARMS : LOW_FIRST, b, round ? 0 : 4, narrow);
  const yaw = calm ? 0 : TAU * turned(beat);
  p[P.PIVOT + 2] = yaw;
  boot(p, 1, calm ? CALM_L : DANCE_L, beat, yaw);
  boot(p, -1, calm ? CALM_R : DANCE_R, beat, yaw);
}

// ---- The snowball ----

const S = SNOWBALL;
const AIM = S.turn;
/** Which way the body is turned (to its left) at a moment. */
export function snowballTurn(t: number): number {
  return AIM * (smoothstep(1.62, 2.42, t) - smoothstep(3.35, 4.2, t));
}

const aimL = planted([0.15, 0.17, 0.02], AIM);
const aimR = planted([-0.13, -0.14, -0.45], AIM);
const midL = planted([0.13, 0.02, 0.1], AIM * 0.55);
const midR = planted([-0.13, -0.05, -0.2], AIM * 0.45);
const THROW_L: Steps = [[0, 0, ...HOME_L, 0], [1.62, 1.9, ...midL, 0.035], [2.34, 2.66, ...aimL, 0.05], [3.35, 3.68, ...midL, 0.035], [4.0, 4.26, ...HOME_L, 0.03]];
const THROW_R: Steps = [[0, 0, ...HOME_R, 0], [1.92, 2.28, ...aimR, 0.035], [3.68, 3.98, ...midR, 0.035], [4.26, 4.48, ...HOME_R, 0.02]];

const THROW_BODY: Keys = [
  [0, 0, -0.02, 0, 0, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
  // Down to the snow, hand along the ground, up again.
  [0.62, -0.01, -0.49, -0.12, 0.66, 0, 0, 0.32, -0.08, -0.04, 0.2, -0.12, -0.06, -0.25, 0, 0],
  [0.98, 0.0, -0.49, -0.1, 0.68, 0, 0, 0.32, 0.06, -0.02, 0.2, 0.08, -0.02, -0.25, 0, 0],
  // Pressing it round.
  [1.45, 0, -0.05, -0.01, 0.05, 0, 0, 0.08, 0, 0, 0.06, 0, 0, 0.16, 0, 0.03],
  [1.95, 0, -0.045, 0, 0.03, 0, 0, 0.04, 0, 0, 0.02, 0, 0, 0.05, 0, -0.05],
  // Weight on the back leg, chest open, then everything forward.
  [2.5, -0.06, -0.07, -0.08, -0.04, -0.2, 0.03, -0.08, -0.18, 0, -0.12, -0.45, 0.05, 0.02, 0.5, 0],
  [2.64, -0.05, -0.075, -0.07, -0.03, -0.18, 0.03, -0.08, -0.18, 0, -0.13, -0.47, 0.05, 0.0, 0.5, 0],
  [2.86, 0.03, -0.06, 0.06, 0.08, 0.14, -0.02, 0.08, 0.14, 0, 0.08, 0.22, -0.03, -0.08, -0.35, 0],
  [3.06, 0.05, -0.08, 0.08, 0.14, 0.2, -0.03, 0.2, 0.18, 0, 0.16, 0.36, -0.06, -0.18, -0.45, 0],
  [3.5, 0.02, -0.03, 0.02, 0.03, 0.05, 0, 0.04, 0.04, 0, 0, 0.08, 0, -0.03, -0.1, 0],
  [4.5, 0, -0.02, 0, 0, 0, 0, 0.03, 0, 0, -0.02, 0, 0, 0, 0, 0],
];

/** Hands round the ball in front of the chest: `gap` between the palms, `up` and `turn` for the pressing. */
const PALM = (t: number, gap: number, up: number, turn: number, out = 0): number[] => [t, -MIDDLING + 0.055 + gap + out, -0.17 + up, 0.27, 0.8, -0.75, -0.1, -0.1, turn, 0.35];
const THROW_R_ARM: Keys = [
  row(0, REST),
  [0.45, 0.06, -0.48, 0.17, 0.7, 0, -0.7, 0, 0.1, 0.1],
  // Overwritten by the ground while the snow is picked up.
  [1.02, -0.05, -0.38, 0.33, 0.8, -0.3, -0.5, -0.4, 0, 0.45],
  PALM(1.4, 0.012, 0, 0), PALM(1.52, 0, 0.025, 0.35), PALM(1.64, 0.014, 0.01, 0), PALM(1.76, 0, -0.02, -0.35), PALM(1.88, 0.014, 0, 0), PALM(2.0, 0, 0.02, 0.3),
  // Back past the ear, clear of the pack and the hat.
  [2.28, 0.14, -0.06, 0.16, 0.8, -0.6, -0.5, -0.1, 0.1, 0.42],
  [2.54, 0.24, 0.2, -0.13, 0.85, -0.2, -0.5, -0.35, 0.2, 0.42],
  [2.66, 0.23, 0.22, -0.15, 0.85, -0.1, -0.5, -0.45, 0.2, 0.42],
  [2.78, 0.13, 0.36, 0.12, 0.9, 0, 0.1, -0.35, 0.2, 0.38],
  [2.86, 0.04, 0.26, 0.41, 0.8, -0.5, 0, 0.1, 0.1, 0.15],
  [3.02, -0.1, -0.1, 0.49, 0.7, -0.7, 0, 0.3, 0, 0.1],
  [3.22, -0.06, -0.36, 0.33, 0.7, -0.5, -0.4, 0.1, 0, 0.2],
  row(3.7, REST), row(4.5, REST),
];
const THROW_L_ARM: Keys = [
  row(0, REST),
  // On the knee while the other hand is in the snow.
  [0.55, 0.04, -0.3, 0.32, 0.8, 0.1, -0.5, -0.2, 0.2, 0.2],
  [1.0, 0.04, -0.3, 0.32, 0.8, 0.1, -0.5, -0.2, 0.2, 0.2],
  PALM(1.4, 0.03, 0, 0), PALM(1.52, 0, -0.02, 0.35), PALM(1.64, 0.014, 0.0, 0), PALM(1.76, 0, 0.025, -0.35), PALM(1.88, 0.014, 0, 0), PALM(2.0, 0, -0.015, 0.3), PALM(2.12, 0.03, 0, 0),
  // Points at the mark, then swings down out of the way.
  [2.5, 0.02, 0.08, 0.49, 0.5, -0.85, 0, -0.1, 0, 0.1],
  [2.66, 0.04, 0.07, 0.49, 0.5, -0.85, 0, -0.1, 0, 0.1],
  [2.88, 0.2, -0.2, 0.26, 0.7, -0.3, -0.6, 0, 0, 0.35],
  [3.1, 0.24, -0.34, -0.06, 0.6, 0, -0.8, 0, 0, 0.35],
  row(3.7, REST), row(4.5, REST),
];

const hipsQ = new THREE.Quaternion();
const torso = new THREE.Quaternion();
const from = new THREE.Vector3();
const arc = new THREE.Vector3();
/** Right wrist while it takes up snow, in the figure's own frame: just over the ground, drawn forward and in. */
const GROUND_KEYS: Keys = [[0.4, -0.25, 0.3, 0.3], [0.7, -0.25, 0.115, 0.34], [1.0, -0.1, 0.11, 0.47], [1.35, -0.05, 0.7, 0.42]];
/** The other wrist rests on the knee. */
const KNEE = [0.22, 0.51, 0.36] as const;

/** Takes a point of the figure's frame to the frame `reach` wants. */
function fromShoulder(p: P.Pose, side: 1 | -1, point: THREE.Vector3, shoulder: number): void {
  const turnBy = (i: number) => q.setFromEuler(e.set(p[i], p[i + 1], p[i + 2]));
  from.set(p[P.HIP], JOINT.hipY + p[P.HIP + 1], p[P.HIP + 2]);
  hipsQ.copy(turnBy(P.J.hips));
  from.add(dir.set(0, 0.1, 0).applyQuaternion(hipsQ));
  torso.copy(hipsQ).multiply(turnBy(P.J.spine));
  from.add(dir.set(0, 0.18, -0.01).applyQuaternion(torso));
  torso.multiply(turnBy(P.J.chest));
  from.add(dir.set(shoulder * side, JOINT.shoulderY - 1.24, 0).applyQuaternion(torso));
  point.sub(from).applyQuaternion(torso.invert());
  point.x *= side;
}

/** Draws a hand from its own path `own` to a point of the figure's frame. */
function toward(p: P.Pose, side: 1 | -1, point: THREE.Vector3, own: Float32Array, w: number, narrow: number, shoulder: number): void {
  fromShoulder(p, side, point, shoulder);
  reach(p, side, lerp(own[0] - narrow, point.x, w), lerp(own[1], point.y, w), lerp(own[2], point.z, w), lerp(own[3], 0.9, w), lerp(own[4], 0.3, w), lerp(own[5], -0.4, w));
}

/** `t` seconds since the climber bent down. */
export function snowball(p: P.Pose, t: number, shoulder: number): void {
  P.stand(p);
  body(p, THROW_BODY, t, 0);
  const pressing = smoothstep(1.1, 1.4, t) * smoothstep(2.3, 2.08, t);
  const narrow = (shoulder - MIDDLING) * pressing;
  arm(p, 1, THROW_L_ARM, t, 0, narrow);
  arm(p, -1, THROW_R_ARM, t, 0, narrow);
  const low = smoothstep(0.4, 0.68, t) * smoothstep(1.35, 1.02, t);
  if (low > 0) {
    const k = follow(GROUND_KEYS, t, 0);
    toward(p, -1, arc.set(k[0], k[1], k[2]), follow(THROW_R_ARM, t, 0), low, narrow, shoulder);
    toward(p, 1, arc.set(KNEE[0], KNEE[1], KNEE[2]), follow(THROW_L_ARM, t, 0), low, narrow, shoulder);
  }
  const yaw = snowballTurn(t);
  p[P.PIVOT + 2] = yaw;
  boot(p, 1, THROW_L, t, yaw);
  boot(p, -1, THROW_R, t, yaw);
}

/** A teammate is seen a moment late: this long a gesture waits for the body to stand still. */
const SHOW_WAIT = 0.8;

/**
 * A wardrobe gesture asked for during a run. It waits a moment for the body to stand still,
 * plays once from the start, and ends as soon as the body does anything else.
 */
export class Showing {
  clip: 'dance' | 'snowball' | null = null;
  private left = 0;
  private wait = 0;
  private begun = false;

  ask(kind: 'dance' | 'snowball'): void {
    this.clip = kind;
    this.left = kind === 'dance' ? DANCE.loop * DANCE.rounds : SNOWBALL.end;
    this.wait = SHOW_WAIT;
    this.begun = false;
  }

  /** Once a frame, after the body has chosen what it does. `showing`: it is doing the gesture now. */
  step(dt: number, showing: boolean): void {
    if (!this.clip) return;
    if (showing) {
      this.begun = true;
      if ((this.left -= dt) <= 0) this.clip = null;
    } else if (this.begun || (this.wait -= dt) <= 0) this.clip = null;
  }

  stop(): void {
    this.clip = null;
  }
}
