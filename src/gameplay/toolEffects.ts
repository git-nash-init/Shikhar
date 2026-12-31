/** What tools look like in the world: the burning flare and the lantern's light. */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { TOOLS } from './balance';
import type { Visuals } from './visuals';

/**
 * One point light is shared by the flare and the lantern. It exists for the
 * whole run at zero intensity, so lighting it never recompiles shaders.
 */
export class ToolEffects {
  readonly root = new THREE.Group();
  private readonly light = new THREE.PointLight(0xffb45a, 0, 16, 1.8);
  private readonly flareGlow: THREE.Mesh;
  private readonly lanternGlow: THREE.Mesh;
  private readonly flareMaterial: THREE.MeshBasicMaterial;
  private readonly lanternMaterial: THREE.MeshBasicMaterial;
  private readonly at = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly opts = { count: 5, scale: 1, direction: this.up };
  private burn = 0;
  private spark = 0;

  constructor(private readonly ctx: GameContext, visuals: Visuals) {
    this.root.name = 'tools';
    this.flareMaterial = visuals.halo.clone();
    this.flareMaterial.color.set(0xff6a48);
    this.lanternMaterial = visuals.halo.clone();
    this.lanternMaterial.color.set(0xffb45a).multiplyScalar(0.5);
    this.flareGlow = new THREE.Mesh(visuals.quad, this.flareMaterial);
    this.lanternGlow = new THREE.Mesh(visuals.quad, this.lanternMaterial);
    for (const mesh of [this.flareGlow, this.lanternGlow]) {
      mesh.visible = false;
      mesh.renderOrder = 9;
      this.root.add(mesh);
    }
  }

  begin(): void {
    if (this.ctx.render.tier !== 'low') this.root.add(this.light);
    else this.light.removeFromParent();
    this.reset();
  }

  igniteFlare(position: THREE.Vector3): void {
    this.burn = TOOLS.flareSeconds;
    this.spark = 0;
    this.at.copy(position);
    this.at.y += 1.9;
    this.ctx.render.spawnParticles('flare', this.at, { count: 46, scale: 1.6, direction: this.up });
  }

  update(dt: number, lanternOn: boolean): void {
    const { camera } = this.ctx.render;
    const now = this.ctx.clock.now;
    const hero = this.ctx.player.position;
    this.flareGlow.visible = this.burn > 0;
    this.lanternGlow.visible = lanternOn;
    if (lanternOn) {
      const f = this.ctx.player.facing;
      this.lanternGlow.position.set(hero.x + Math.cos(f) * -0.35 + Math.sin(f) * 0.15, hero.y + 0.95, hero.z + Math.sin(f) * 0.35 + Math.cos(f) * 0.15);
      this.lanternGlow.quaternion.copy(camera.quaternion);
      this.lanternGlow.scale.setScalar(1.5 + Math.sin(now * 9) * 0.06);
    }
    if (this.burn > 0) {
      this.burn -= dt;
      this.spark -= dt;
      if (this.spark <= 0) {
        this.spark = 0.13;
        this.ctx.render.spawnParticles('flare', this.at, this.opts);
      }
      const k = Math.min(1, this.burn) * (0.9 + 0.1 * Math.sin(now * 31));
      this.flareGlow.position.copy(this.at);
      this.flareGlow.quaternion.copy(camera.quaternion);
      this.flareGlow.scale.setScalar(7 * k);
      this.light.color.set(0xff5436);
      this.light.intensity = 70 * k;
      this.light.position.copy(this.at);
    } else {
      this.light.color.set(0xffb45a);
      this.light.intensity = lanternOn ? 16 : 0;
      this.light.position.set(hero.x, hero.y + 1.7, hero.z);
    }
  }

  reset(): void {
    this.burn = 0;
    this.light.intensity = 0;
    this.flareGlow.visible = false;
    this.lanternGlow.visible = false;
  }

  end(): void {
    this.reset();
    this.light.removeFromParent();
  }

  dispose(): void {
    this.end();
    this.flareMaterial.dispose();
    this.lanternMaterial.dispose();
    this.light.dispose();
  }
}
