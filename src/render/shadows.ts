/**
 * The key light and its shadow map.
 *
 * Low and medium use one map fitted around the area ahead of the camera and
 * snapped to its own texel grid. High uses three's SunLight, whose two
 * cascades are rotation-stable and snapped the same way.
 */
import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import type { BeamSource } from './post';
import type { TierConfig } from './tiers';

/**
 * Rounds a point to the texel grid of a shadow map seen along `direction`.
 * The result moves in whole texels, so static shadow edges never crawl.
 */
export function snapToTexels(point: THREE.Vector3, direction: THREE.Vector3, texel: number): THREE.Vector3 {
  // Any fixed basis perpendicular to the light works, as long as it only depends on the light.
  up.set(0, 1, 0);
  if (Math.abs(direction.y) > 0.99) up.set(0, 0, 1);
  right.crossVectors(up, direction).normalize();
  top.crossVectors(direction, right);
  const x = Math.round(point.dot(right) / texel) * texel;
  const y = Math.round(point.dot(top) / texel) * texel;
  const z = Math.round(point.dot(direction));
  return point.copy(right).multiplyScalar(x).addScaledVector(top, y).addScaledVector(direction, z);
}
const up = new THREE.Vector3();
const right = new THREE.Vector3();
const top = new THREE.Vector3();

export class KeyLightSystem {
  private light: THREE.DirectionalLight | SunLight | null = null;
  private config: TierConfig['shadow'] | null = null;
  private readonly center = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  /** Light direction used for shadows; follows the sun in small steps so shadows do not shimmer. */
  private readonly heldDirection = new THREE.Vector3(0, 1, 0);

  private reach = 1;

  constructor(private readonly scene: THREE.Scene) {}

  configure(config: TierConfig['shadow']): void {
    if (this.config === config) return;
    this.remove();
    this.config = config;
    if (config.cascades === 2) {
      const light = new SunLight(0xffffff, 1);
      light.shadow.mapSize.set(config.mapSize, config.mapSize);
      light.shadow.camera.near = 0.5;
      light.shadow.camera.far = config.reach;
      light.shadow.bias = -0.0004;
      light.shadow.normalBias = 0.05;
      light.shadow.radius = config.radius;
      this.light = light;
    } else {
      const light = new THREE.DirectionalLight(0xffffff, 1);
      const camera = light.shadow.camera;
      camera.near = 1;
      camera.far = 320;
      light.shadow.mapSize.set(config.mapSize, config.mapSize);
      light.shadow.bias = -0.0005;
      light.shadow.normalBias = config.mapSize > 1024 ? 0.06 : 0.1;
      light.shadow.radius = config.radius;
      this.light = light;
      this.scene.add(light.target);
    }
    this.light.name = 'keyLight';
    this.scene.add(this.light);
    this.fit();
  }

  /** Shrinks the covered area (1 = as configured): fewer casters to draw. */
  setReach(share: number): void {
    if (this.reach === share) return;
    this.reach = share;
    this.fit();
  }

  private fit(): void {
    const { light, config } = this;
    if (!light || !config || config.cascades === 2) return;
    const camera = (light as THREE.DirectionalLight).shadow.camera;
    camera.left = camera.bottom = -config.reach * this.reach;
    camera.right = camera.top = config.reach * this.reach;
    camera.updateProjectionMatrix();
  }

  update(camera: THREE.PerspectiveCamera, direction: THREE.Vector3, color: readonly number[], intensity: number, shadows: boolean): void {
    const light = this.light;
    const config = this.config;
    if (!light || !config) return;
    light.color.setRGB(color[0], color[1], color[2]);
    light.intensity = intensity;
    light.castShadow = shadows;
    if (this.heldDirection.dot(direction) < 0.99999) this.heldDirection.copy(direction);
    if (config.cascades === 2) {
      light.position.copy(this.heldDirection);
      return;
    }
    const reach = config.reach * this.reach;
    const e = camera.matrixWorld.elements;
    this.forward.set(-e[8], 0, -e[10]);
    if (this.forward.lengthSq() > 1e-6) this.forward.normalize();
    this.center.set(e[12], e[13], e[14]).addScaledVector(this.forward, reach * 0.68);
    // Looking down (or orbiting from above), stay near what is in view.
    this.center.y += Math.max(-12, -e[9] * 8);
    snapToTexels(this.center, this.heldDirection, (reach * 2) / config.mapSize);
    const target = (light as THREE.DirectionalLight).target;
    target.position.copy(this.center);
    light.position.copy(this.center).addScaledVector(this.heldDirection, 160);
    target.updateMatrixWorld();
  }

  /** The shadow map of the last frame, for marching sunbeams through it. */
  beamSource(out: BeamSource): BeamSource | null {
    const light = this.light;
    const map = light?.castShadow ? light.shadow.map?.depthTexture : null;
    if (!light || !map) return null;
    out.map = map;
    if (this.config!.cascades === 2) {
      const shadow = (light as SunLight).shadow;
      out.near.copy(shadow.getMatrix(0));
      out.far.copy(shadow.getMatrix(1));
    } else out.near.copy((light as THREE.DirectionalLight).shadow.matrix);
    return out;
  }

  private remove(): void {
    const light = this.light;
    if (!light) return;
    this.scene.remove(light);
    if (light instanceof THREE.DirectionalLight) this.scene.remove(light.target);
    light.dispose();
    this.light = null;
  }

  dispose(): void {
    this.remove();
    this.config = null;
  }
}
