/** The slope keeps shedding boulders in lanes across the trail, each with its own steady beat to time. */
import * as THREE from 'three';
import { clamp } from '../../core/noise';
import { hideInstance } from '../visuals';
import { ROCKSLIDE } from './plan';
import { SetPiece } from './piece';

interface Rock { on: boolean; lane: number; x: number; y: number; z: number; vy: number; r: number; angle: number; near: boolean; hit: boolean }

export class Rockslide extends SetPiece {
  override readonly sources = ['rockfall'] as const;
  private mesh!: THREE.InstancedMesh;
  private readonly rocks: Rock[] = [];
  private lanes: { z: number; next: number }[] = [];

  override build(): void {
    const { plan } = this;
    const lanes = plan.difficulty > 0.5 ? 4 : 3;
    for (let i = 0; i < lanes; i++) this.lanes.push({ z: plan.z + (i + 1) * ROCKSLIDE.laneGap, next: ROCKSLIDE.warning + i * 0.9 });
    const rubble = 16;
    this.mesh = this.instanced(this.world.visuals.boulder, this.ctx.render.materials.rock(), 12 + rubble);
    for (let i = 0; i < 12; i++) {
      this.rocks.push({ on: false, lane: 0, x: 0, y: 0, z: 0, vy: 0, r: 1, angle: 0, near: false, hit: false });
      hideInstance(this.mesh, i);
    }
    // Rubble beside the lanes shows where they run.
    for (let i = 0; i < rubble; i++) {
      const z = this.lanes[i % lanes].z + this.rng.range(-1.6, 1.6);
      const x = this.centre(z) + (i % 3 ? plan.side : -plan.side) * this.rng.range(4.5, 13);
      const r = this.rng.range(0.18, 0.62);
      this.q.setFromEuler(this.e.set(i, i * 2, 0));
      this.m.compose(this.p.set(x, this.ground(x, z) + r * 0.3, z), this.q, this.s.set(r * 1.2, r * 0.85, r));
      this.mesh.setMatrixAt(12 + i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  start(): void {
    const z = this.plan.z + ROCKSLIDE.laneGap * 2;
    const x = this.centre(z) + this.plan.side * this.plan.reach;
    this.ctx.events.emit('hazard:triggered', { kind: 'rockfall', position: new THREE.Vector3(x, this.ground(x, z), z) });
    this.ctx.render.addCameraShake(0.4);
    for (let i = 0; i < 4; i++) this.puff('dust', x - this.plan.side * i * 2, this.ground(x, z) + 1, z + (i - 1.5) * 5, 12, 2.4);
  }

  step(dt: number): boolean {
    this.time += dt;
    const { plan } = this;
    const hero = this.ctx.player.position;
    let nearest = 30;
    for (const lane of this.lanes) {
      if (this.time < lane.next) continue;
      lane.next += ROCKSLIDE.period;
      let rock: Rock | null = null;
      for (const candidate of this.rocks) if (!candidate.on && !rock) rock = candidate;
      if (!rock) continue;
      rock.on = true;
      rock.near = rock.hit = false;
      rock.r = ROCKSLIDE.radius * this.rng.range(0.8, 1.15);
      rock.z = lane.z;
      rock.x = this.centre(lane.z) + plan.side * plan.reach;
      rock.y = this.ground(rock.x, rock.z) + 1.4;
      rock.vy = 1;
      const x = this.centre(lane.z);
      this.world.marks.add(x, this.ground(x, lane.z), lane.z, rock.r + 0.8, plan.reach / ROCKSLIDE.speed);
      this.puff('dust', rock.x, rock.y, rock.z, 7, 1.6);
    }
    for (let i = 0; i < this.rocks.length; i++) {
      const b = this.rocks[i];
      if (!b.on) continue;
      b.x -= plan.side * ROCKSLIDE.speed * dt;
      b.vy -= 22 * dt;
      b.y += b.vy * dt;
      b.angle += dt * 9;
      const floor = this.ground(b.x, b.z) + b.r * 0.85;
      if (b.y < floor) {
        b.y = floor;
        if (b.vy < -4) {
          this.puff('dust', b.x, floor - b.r, b.z, 6, 1.3);
          if (Math.hypot(b.x - hero.x, b.z - hero.z) < 14) this.ctx.render.addCameraShake(0.12);
        }
        b.vy = Math.max(2, -b.vy * 0.4);
      }
      const flat = Math.hypot(hero.x - b.x, hero.z - b.z);
      nearest = Math.min(nearest, flat);
      if (this.world.heroActive && !b.hit && Math.abs(hero.y + 0.9 - b.y) < b.r + 1) {
        const reach = b.r + 0.4;
        if (flat < reach) {
          b.hit = true;
          if (this.world.hurt(ROCKSLIDE.damage, 'rockfall', this.p.set(b.x, b.y, b.z)) > 0) {
            this.world.knock(-plan.side * 5, 3, 4);
            this.puff('rockDebris', b.x, b.y, b.z, 14);
          }
        } else if (flat < reach + 1.1) b.near = true;
        else if (b.near) {
          b.near = false;
          this.world.brush('rockfall', this.p.set(b.x, b.y, b.z));
        }
      }
      if ((this.centre(b.z) - b.x) * plan.side > 17) {
        b.on = false;
        this.puff('rockDebris', b.x, b.y, b.z, 8);
        hideInstance(this.mesh, i);
        continue;
      }
      this.q.setFromEuler(this.e.set(0.2, 0.3, b.angle * plan.side));
      this.m.compose(this.p.set(b.x, b.y, b.z), this.q, this.s.setScalar(b.r));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.danger = clamp(1 - nearest / 22, 0.25, 0.85);
    return hero.z > plan.end || hero.z < plan.z - 20 || this.time > 26;
  }
}
