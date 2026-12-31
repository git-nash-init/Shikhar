/** A whiteout rolls down on the hero. Warmth drains, wraiths hunt in it, and only shelter helps. */
import * as THREE from 'three';
import { clamp } from '../../core/noise';
import { settle } from '../layout';
import { hunterCount } from '../spawner';
import { hideInstance, snowyRock } from '../visuals';
import { BLIZZARD } from './plan';
import { SetPiece } from './piece';

export class BlizzardFront extends SetPiece {
  private wall!: THREE.InstancedMesh;
  private drift!: THREE.InstancedMesh;
  private readonly rocks: { x: number; z: number; r: number }[] = [];
  private frontZ = 0;
  private inside = false;
  private marked = 0;
  private brewing = false;
  private swirl = 0;
  private thick = 0;

  override build(): void {
    const { plan } = this;
    const { visuals } = this.world;
    // Leaning rocks along the way to crouch behind.
    const mesh = this.instanced(this.low ? visuals.cragPlain : visuals.crag, snowyRock(this.ctx.render.materials.rock()), 6);
    for (let i = 0; i < 3; i++) {
      const z = plan.z + 22 + i * 28;
      const x = this.centre(z) + (i % 2 ? 1 : -1) * 4.2;
      const r = 1.9;
      this.rocks.push({ x, z, r });
      for (let k = 0; k < 2; k++) {
        const size = k ? 1.2 : r;
        const xx = x + k * 1.9 * (i % 2 ? 1 : -1);
        this.q.setFromEuler(this.e.set(this.rng.range(-0.2, 0.2), this.rng.range(0, 6), 0));
        this.m.compose(this.p.set(xx, this.ground(xx, z) + size * 0.4, z), this.q, this.s.set(size, size * 1.35, size));
        mesh.setMatrixAt(i * 2 + k, this.m);
      }
    }
    this.wall = this.instanced(visuals.quad, visuals.powder, this.low ? 9 : 22, false);
    this.wall.renderOrder = 7;
    this.wall.visible = false;
    this.drift = this.instanced(visuals.quad, visuals.whiteout, this.low ? 5 : 16, false);
    this.drift.renderOrder = 8;
    this.drift.visible = false;
  }

  /** Sheets of driven snow between the hero and everything further off than a few steps. */
  private blow(dt: number, safe: boolean): void {
    const hero = this.ctx.player.position;
    const w = this.ctx.world.weather.wind;
    const force = Math.hypot(w.x, w.z) || 1;
    const windX = w.x / force;
    const windZ = w.z / force;
    this.swirl += dt;
    this.thick += ((this.inside ? (safe ? 0.75 : 1) : 0) - this.thick) * Math.min(1, dt * 1.5);
    this.drift.visible = this.thick > 0.02;
    const n = this.drift.count;
    for (let i = 0; i < n; i++) {
      // Each sheet crosses a box around the hero on the wind and starts again on the other side.
      const u = ((i * 0.618 + this.swirl * (0.42 + (i % 5) * 0.05)) % 1) * 2 - 1;
      const v = (((i * 0.377) % 1) * 2 - 1) * 17;
      const x = hero.x + windX * u * 24 - windZ * v;
      const z = hero.z + 9 + windZ * u * 24 + windX * v;
      const near = Math.hypot(x - hero.x, z - hero.z);
      const size = (9 + (i % 4) * 2.4) * this.thick * clamp((near - 3) / 5, 0, 1) * (1 - Math.abs(u) ** 4);
      this.m.compose(this.p.set(x, this.ground(x, z) + 1.5 + (i % 5) * 1.3, z), this.ctx.render.camera.quaternion, this.s.set(Math.max(0.001, size * 1.9), Math.max(0.001, size), 1));
      this.drift.setMatrixAt(i, this.m);
    }
    this.drift.instanceMatrix.needsUpdate = true;
  }

  override idle(): void {
    // The sky closes in before the front is there.
    if (!this.brewing && this.time === 0 && this.ctx.player.position.z > this.plan.z - 34 && this.ctx.gameplay.run) {
      this.brewing = true;
      this.ctx.world.setWeather('snow', 0.85);
    }
    for (const r of this.rocks) this.solid(r.x, r.z, r.r * 0.85 + 0.4);
  }

  start(): void {
    this.frontZ = this.ctx.player.position.z + BLIZZARD.ahead;
    this.wall.visible = true;
    this.ctx.world.setWeather('blizzard', 0.95);
    this.ctx.render.addCameraShake(0.3);
  }

  override focus(out: THREE.Vector3): THREE.Vector3 {
    const r = this.rocks[0];
    return out.set(r.x, this.ground(r.x, r.z), r.z);
  }

  /** Caves, walls, fires and the leaning rocks keep the wind off. */
  sheltered(x: number, z: number): boolean {
    for (const f of this.ctx.world.features) {
      if (f.kind !== 'cave' && f.kind !== 'ruin' && f.kind !== 'campfire' && f.kind !== 'tent') continue;
      if (Math.hypot(x - f.position.x, z - f.position.z) < f.radius + 2.5) return true;
    }
    for (const r of this.rocks) if (Math.hypot(x - r.x, z - r.z) < r.r + 2) return true;
    return false;
  }

  step(dt: number): boolean {
    this.time += dt;
    const hero = this.ctx.player.position;
    const speed = BLIZZARD.ahead / BLIZZARD.arrive;
    this.frontZ -= speed * dt;
    if (this.frontZ > hero.z - 30) {
      const n = this.wall.count;
      for (let i = 0; i < n; i++) {
        const x = this.centre(this.frontZ) + (((i * 0.618) % 1) * 2 - 1) * 34;
        const z = this.frontZ + ((i * 7) % 11);
        const size = 13 + 5 * Math.sin(this.time * 1.2 + i);
        this.m.compose(this.p.set(x, this.ground(x, z) + size * (0.25 + (i % 4) * 0.22), z), this.turned(i, 0.2), this.s.setScalar(size));
        this.wall.setMatrixAt(i, this.m);
      }
      this.wall.instanceMatrix.needsUpdate = true;
    } else if (this.wall.visible) {
      this.wall.visible = false;
      for (let i = 0; i < this.wall.count; i++) hideInstance(this.wall, i);
    }
    if (!this.inside && this.frontZ < hero.z) {
      this.inside = true;
      this.ctx.render.addCameraShake(0.5);
      const hunters = hunterCount(this.plan.difficulty);
      for (let i = 0; i < hunters; i++) {
        const z = hero.z + 17 + i * 5;
        const spot = settle(this.ctx.world, this.centre(z) + (i % 2 ? 9 : -9), z, 0.7);
        this.ctx.creatures.spawn('wraith', new THREE.Vector3(spot.x, this.ground(spot.x, spot.z), spot.z), { difficulty: this.plan.difficulty * 0.8 });
      }
    }
    const safe = this.sheltered(hero.x, hero.z);
    this.blow(dt, safe);
    if (this.inside) {
      const v = this.ctx.vitals;
      if (safe) v.warmth = Math.min(v.maxWarmth, v.warmth + BLIZZARD.shelterWarmth * dt);
      else this.world.chill(BLIZZARD.warmthPerSecond * dt);
      if (v.warmth <= 0) this.caught = true;
      if (this.time > this.marked) {
        this.marked = this.time + 1.4;
        let best = this.rocks[0];
        for (const r of this.rocks) if (Math.abs(r.z - hero.z) < Math.abs(best.z - hero.z)) best = r;
        this.world.marks.add(best.x, this.ground(best.x, best.z), best.z, best.r + 1.8, 1.5, true);
      }
    }
    this.danger = this.inside ? (safe ? 0.25 : 0.7) : clamp(this.time / BLIZZARD.arrive, 0, 0.6);
    const over = this.time > BLIZZARD.arrive + BLIZZARD.hold || hero.z > this.plan.end + 40;
    return over;
  }

  /** The sky goes back to what the route planned. */
  override stop(): void {
    this.drift.visible = this.wall.visible = false;
    const { run } = this.ctx.gameplay;
    if (!run) return;
    const { weather } = run.plan.stages[run.stageIndex];
    this.ctx.world.setWeather(weather, weather === 'clear' ? 0.25 : 0.55);
  }
}
