/** The snowball of the wardrobe's gesture: grows in the hand, flies in an arc, bursts. Hits nothing. */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import type { GameContext } from '../core/types';
import { SNOWBALL } from './gestures';
import type { GroundFn, HumanRig } from './humanRig';

const RADIUS = 0.043;
const GRAVITY = 9.8;
/** Metres to where it lands, and the seconds it takes: a lob, not a bullet. */
const LOB = { far: 1.75, seconds: 0.68 } as const;
/** Frames it is drawn, too small to see, when the camp appears: its shader is then ready before the first throw. */
const WARM_FRAMES = 3;

function lump(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(RADIUS, 1);
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i), y = at.getY(i), z = at.getZ(i);
    // By place, not by number: corners that touch must stay together.
    const k = 1 + 0.06 * Math.sin(x * 170 + 1) * Math.cos(y * 140) + 0.05 * Math.sin(z * 190 + y * 90);
    at.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

export class Snowball {
  readonly mesh: THREE.Mesh;
  /** Where it is, for eyes that follow it. */
  readonly position: THREE.Vector3;
  flying = false;
  private air = 0;
  private scooped = false;
  private done = false;
  private warm = WARM_FRAMES;
  private readonly velocity = new THREE.Vector3();
  private readonly other = new THREE.Vector3();
  private readonly puff = { count: 18, scale: 0.55 };
  private readonly crumbs = { count: 5, scale: 0.6 };

  constructor(private readonly ctx: Pick<GameContext, 'render' | 'save' | 'audio'>, private readonly ground: GroundFn) {
    this.mesh = new THREE.Mesh(lump(), ctx.render.materials.standard({ color: 0xf1f6fc, roughness: 0.92 }));
    this.mesh.name = 'snowball';
    this.mesh.frustumCulled = false;
    this.position = this.mesh.position;
    this.mesh.scale.setScalar(1e-4);
  }

  /** Call when the gesture starts. */
  start(): void {
    this.flying = this.scooped = this.done = false;
  }

  /** In the camp from the start, so that nothing is made or compiled at the first throw. */
  enter(scene: THREE.Object3D): void {
    this.warm = WARM_FRAMES;
    this.mesh.visible = true;
    this.mesh.scale.setScalar(1e-4);
    scene.add(this.mesh);
  }

  /** After the figure has moved. */
  update(rig: HumanRig, dt: number): void {
    const { mesh, position } = this;
    if (this.flying) {
      this.fly(dt);
      return;
    }
    const t = rig.clip === 'snowball' ? rig.moment : -1;
    if (t < SNOWBALL.scoop || this.done) {
      if (this.warm > 0) this.warm--;
      else mesh.visible = false;
      return;
    }
    if (!mesh.visible || this.warm > 0) {
      this.warm = 0;
      mesh.visible = true;
    }
    rig.palm(-1, position);
    const both = smoothstep(SNOWBALL.joined - 0.12, SNOWBALL.joined, t) * smoothstep(SNOWBALL.parted, SNOWBALL.parted - 0.1, t);
    if (both > 0) position.lerp(rig.palm(1, this.other), both * 0.5);
    // A handful first, then pressed into a ball.
    const size = lerp(0.25, 0.72, smoothstep(SNOWBALL.scoop, SNOWBALL.scooped, t)) + 0.28 * smoothstep(SNOWBALL.joined, SNOWBALL.parted - 0.1, t);
    const loose = 1 - smoothstep(SNOWBALL.joined, SNOWBALL.parted - 0.2, t);
    mesh.scale.set(size * (1 + 0.25 * loose), size * (1 - 0.2 * loose), size);
    mesh.rotation.set(t * 2.1, 0, t * 1.3);
    if (!this.scooped) {
      this.scooped = true;
      if (!this.calm) this.ctx.render.spawnParticles('footSnow', position, this.crumbs);
      this.ctx.audio?.play('stepSnow', { volume: 0.35, position });
    }
    if (t >= SNOWBALL.release) this.let(rig);
  }

  private get calm(): boolean {
    return this.ctx.save.data.settings.reduceMotion === true;
  }

  private let(rig: HumanRig): void {
    const { position, velocity } = this;
    this.flying = true;
    this.air = 0;
    this.mesh.scale.setScalar(1);
    const heading = rig.anchor.rotation.y + SNOWBALL.turn;
    const x = rig.anchor.position.x + Math.sin(heading) * LOB.far, z = rig.anchor.position.z + Math.cos(heading) * LOB.far;
    const T = LOB.seconds;
    velocity.set((x - position.x) / T, (this.ground(x, z) + RADIUS * 0.4 - position.y) / T + (GRAVITY * T) / 2, (z - position.z) / T);
  }

  private fly(dt: number): void {
    const { position, velocity } = this;
    const step = clamp(dt, 0, LOB.seconds - this.air);
    this.air += dt;
    position.addScaledVector(velocity, step);
    position.y -= (GRAVITY * step * step) / 2;
    velocity.y -= GRAVITY * step;
    this.mesh.rotation.x += dt * 9;
    if (this.air < LOB.seconds) return;
    this.flying = false;
    this.done = true;
    this.mesh.visible = false;
    if (!this.calm) this.ctx.render.spawnParticles('snowPuff', position, this.puff);
    this.ctx.audio?.play('stepSnow', { volume: 0.55, position });
  }

  leave(): void {
    this.mesh.removeFromParent();
    this.flying = false;
    this.done = true;
  }

  dispose(): void {
    this.leave();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
