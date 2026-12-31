import * as THREE from 'three';
import { clamp } from '../core/noise';

const dir = new THREE.Vector3();
const pole = new THREE.Vector3();
const side = new THREE.Vector3();
const down = new THREE.Vector3();
const basis = new THREE.Matrix4();
const bendQ = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);

/**
 * Two-bone leg. `target` is the ankle relative to the hip joint in the parent
 * bone's frame. The bones rest pointing down. `kneeOut` turns the knee away from
 * straight ahead; `sign` is 1 for knees that bend forward, -1 for dog elbows.
 */
export function solveLeg(upper: THREE.Object3D, lower: THREE.Object3D, target: THREE.Vector3, l1: number, l2: number, kneeOut: number, sign: 1 | -1): void {
  const reach = clamp(target.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.9985);
  dir.copy(target).normalize();
  pole.set(Math.sin(kneeOut), 0, Math.cos(kneeOut));
  // Keep a stable frame even when the leg points along the pole.
  if (Math.abs(dir.dot(pole)) > 0.97) pole.set(0, 1, 0.2).normalize();
  down.copy(dir).negate();
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  side.crossVectors(down, pole);
  basis.makeBasis(side, down, pole);
  const a = Math.acos(clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1));
  const k = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - reach * reach) / (2 * l1 * l2), -1, 1));
  upper.quaternion.setFromRotationMatrix(basis).multiply(bendQ.setFromAxisAngle(X, -a * sign));
  lower.quaternion.setFromAxisAngle(X, k * sign);
}
