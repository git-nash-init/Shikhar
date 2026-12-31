/** Bones of the people: where they sit at rest, who hangs from whom, and body proportions. */
import type { CharacterId, NpcId } from '../core/types';
import { FACE, HEAD, eyeCentre, type FaceSpec } from './faceShape';
import type { Vec } from './meshBuilder';

export type HumanId = CharacterId | Exclude<NpcId, 'sheru'>;

export const B = {
  hips: 0, spine: 1, chest: 2, neck: 3, head: 4,
  uArmL: 5, lArmL: 6, handL: 7, uArmR: 8, lArmR: 9, handR: 10,
  uLegL: 11, lLegL: 12, footL: 13, uLegR: 14, lLegR: 15, footR: 16,
  dangle1: 17, dangle2: 18,
  socketL: 19, eyeL: 20, lidUpL: 21, lidLowL: 22, socketR: 23, eyeR: 24, lidUpR: 25, lidLowR: 26,
  fingersL: 27, tipsL: 28, thumbL: 29, fingersR: 30, tipsR: 31, thumbR: 32,
} as const;
export const BONE_COUNT = 33;

export interface HumanSpec {
  id: HumanId;
  /** Overall scale against the 1.75 m base figure. */
  scale: number;
  shoulder: number;
  girth: number;
  /** Arm and leg thickness. */
  limb: number;
  /** Forward stoop in radians. */
  stoop: number;
  robe: boolean;
  /** Size of the head against life; a little large reads better at phone size. */
  head: number;
  face: FaceSpec;
}

const face = (o: Partial<FaceSpec>): FaceSpec => ({ ...FACE, ...o });

const SPECS: Record<HumanId, HumanSpec> = {
  tara: {
    id: 'tara', scale: 0.97, shoulder: 0.176, girth: 0.95, limb: 0.94, stoop: 0, robe: false, head: 1.17,
    face: face({ width: 0.99, jaw: 0.85, chin: 0.7, cheek: 1.2, brow: 0.45, noseLong: 0.8, noseWide: 0.92, noseBridge: 0.75, noseTip: 0.002, lipUp: 1.2, lipLow: 1.3, mouth: 0.88, eye: 1.13, slant: 0.1, lid: 0.12 }),
  },
  dorje: {
    id: 'dorje', scale: 1.05, shoulder: 0.216, girth: 1.17, limb: 1.13, stoop: 0.02, robe: false, head: 1.15,
    face: face({ width: 1.07, jaw: 1.12, chin: 1.25, chinOut: 0.001, cheek: 1.35, brow: 1.25, noseLong: 0.98, noseWide: 1.2, noseBridge: 0.85, noseTip: -0.001, lipUp: 0.8, lipLow: 0.95, mouth: 1.08, eye: 0.98, slant: 0.09, lid: -0.14, age: 0.45 }),
  },
  kabir: {
    id: 'kabir', scale: 1.03, shoulder: 0.186, girth: 0.93, limb: 0.96, stoop: 0, robe: false, head: 1.13,
    face: face({ width: 0.95, jaw: 0.98, chin: 1.05, cheek: 0.85, brow: 1.15, noseLong: 1.2, noseWide: 1.02, noseBridge: 1.35, noseTip: -0.0015, lipUp: 0.9, lipLow: 1.05, mouth: 1.02, eye: 1.05, slant: 0.01, lid: -0.02, age: 0.12 }),
  },
  meher: {
    id: 'meher', scale: 0.96, shoulder: 0.171, girth: 0.92, limb: 0.92, stoop: 0, robe: false, head: 1.16,
    face: face({ width: 0.965, jaw: 0.83, chin: 0.75, cheek: 1.0, brow: 0.5, noseLong: 0.98, noseWide: 0.88, noseBridge: 1.1, noseTip: 0.0005, lipUp: 1.2, lipLow: 1.35, mouth: 0.88, eye: 1.11, slant: 0.06, lid: 0.04 }),
  },
  pema: {
    id: 'pema', scale: 0.93, shoulder: 0.176, girth: 1.08, limb: 1.05, stoop: 0.05, robe: true, head: 1.17,
    face: face({ width: 1.05, jaw: 1.06, chin: 0.9, cheek: 1.5, brow: 0.6, noseLong: 0.88, noseWide: 1.15, noseBridge: 0.7, lipUp: 0.85, lipLow: 0.95, mouth: 0.97, eye: 0.98, slant: 0.05, lid: -0.12, age: 0.7 }),
  },
  tenzin: {
    id: 'tenzin', scale: 0.97, shoulder: 0.184, girth: 1.0, limb: 0.98, stoop: 0.1, robe: true, head: 1.15,
    face: face({ width: 0.98, jaw: 0.96, chin: 1.0, cheek: 1.15, brow: 1.1, noseLong: 1.1, noseWide: 1.12, noseBridge: 1.0, noseTip: -0.002, lipUp: 0.65, lipLow: 0.75, mouth: 1.06, eye: 0.93, slant: -0.02, lid: -0.26, age: 1 }),
  },
};
export const getHumanSpec = (id: HumanId): HumanSpec => SPECS[id];

export const JOINT = { hipY: 0.96, thighY: 0.92, kneeY: 0.5, ankleY: 0.085, hipX: 0.095, shoulderY: 1.405, elbowY: 1.12, wristY: 0.87, neckY: 1.47, headY: 1.55 } as const;
export const THIGH = JOINT.thighY - JOINT.kneeY;
export const SHIN = JOINT.kneeY - JOINT.ankleY;
/** Eyes are built round and stretched sideways by their socket bone, which makes them almonds. */
export const EYE_STRETCH = 1.3;
export const EYE_TALL = 1.12;

/** Rest positions of the bones in figure space, and their parents. */
export function bonePositions(spec: HumanSpec): { parent: number; p: Vec }[] {
  const s = spec.shoulder;
  const at = (side: 1 | -1): Vec => {
    const c = eyeCentre(spec.face, side);
    return [c[0] + HEAD[0], c[1] + HEAD[1], c[2] + HEAD[2]];
  };
  const l = at(1), r = at(-1);
  const hand = (side: 1 | -1, base: number): { parent: number; p: Vec }[] => [
    { parent: base, p: [s * side, 0.79, -0.008] },
    { parent: side > 0 ? B.fingersL : B.fingersR, p: [s * side, 0.752, -0.008] },
    { parent: base, p: [s * side - 0.012 * side, 0.835, 0.026] },
  ];
  return [
    { parent: -1, p: [0, JOINT.hipY, 0] },
    { parent: B.hips, p: [0, 1.06, 0] },
    { parent: B.spine, p: [0, 1.24, -0.01] },
    { parent: B.chest, p: [0, JOINT.neckY, -0.018] },
    { parent: B.neck, p: [0, JOINT.headY, -0.006] },
    { parent: B.chest, p: [s, JOINT.shoulderY, -0.01] },
    { parent: B.uArmL, p: [s, JOINT.elbowY, -0.01] },
    { parent: B.lArmL, p: [s, JOINT.wristY, -0.01] },
    { parent: B.chest, p: [-s, JOINT.shoulderY, -0.01] },
    { parent: B.uArmR, p: [-s, JOINT.elbowY, -0.01] },
    { parent: B.lArmR, p: [-s, JOINT.wristY, -0.01] },
    { parent: B.hips, p: [JOINT.hipX, JOINT.thighY, 0] },
    { parent: B.uLegL, p: [JOINT.hipX, JOINT.kneeY, 0] },
    { parent: B.lLegL, p: [JOINT.hipX, JOINT.ankleY, 0] },
    { parent: B.hips, p: [-JOINT.hipX, JOINT.thighY, 0] },
    { parent: B.uLegR, p: [-JOINT.hipX, JOINT.kneeY, 0] },
    { parent: B.lLegR, p: [-JOINT.hipX, JOINT.ankleY, 0] },
    { parent: B.head, p: [0.055, 1.535, -0.085] },
    { parent: B.dangle1, p: [0.16, 1.4, -0.145] },
    { parent: B.head, p: l }, { parent: B.socketL, p: l }, { parent: B.socketL, p: l }, { parent: B.socketL, p: l },
    { parent: B.head, p: r }, { parent: B.socketR, p: r }, { parent: B.socketR, p: r }, { parent: B.socketR, p: r },
    ...hand(1, B.handL), ...hand(-1, B.handR),
  ];
}
