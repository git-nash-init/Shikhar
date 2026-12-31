/** Static colliders: upright circles and wall segments in a uniform grid. No allocation while querying. */
import type * as THREE from 'three';

const CELL = 8;
const STRIDE = 7; // ax, az, bx, bz, radius, bottom, top (a circle has a = b)

export class Colliders {
  private data: number[] = [];
  private minX = 0;
  private minZ = 0;
  private nx = 0;
  private nz = 0;
  private start = new Int32Array(1);
  private items = new Int32Array(0);

  get count(): number {
    return this.data.length / STRIDE;
  }

  circle(x: number, z: number, radius: number, bottom: number, top: number): void {
    this.data.push(x, z, x, z, radius, bottom, top);
  }

  wall(ax: number, az: number, bx: number, bz: number, halfThickness: number, bottom: number, top: number): void {
    this.data.push(ax, az, bx, bz, halfThickness, bottom, top);
  }

  /** Sorts everything into cells. Call after the last addition; may be called again. */
  build(): void {
    const d = this.data;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < d.length; i += STRIDE) {
      const r = d[i + 4];
      minX = Math.min(minX, d[i] - r, d[i + 2] - r);
      maxX = Math.max(maxX, d[i] + r, d[i + 2] + r);
      minZ = Math.min(minZ, d[i + 1] - r, d[i + 3] - r);
      maxZ = Math.max(maxZ, d[i + 1] + r, d[i + 3] + r);
    }
    if (!d.length) minX = minZ = maxX = maxZ = 0;
    this.minX = minX;
    this.minZ = minZ;
    this.nx = Math.floor((maxX - minX) / CELL) + 1;
    this.nz = Math.floor((maxZ - minZ) / CELL) + 1;
    const cells: number[][] = [];
    for (let i = 0; i < d.length; i += STRIDE) {
      const r = d[i + 4];
      const x0 = this.cx(Math.min(d[i], d[i + 2]) - r);
      const x1 = this.cx(Math.max(d[i], d[i + 2]) + r);
      const z0 = this.cz(Math.min(d[i + 1], d[i + 3]) - r);
      const z1 = this.cz(Math.max(d[i + 1], d[i + 3]) + r);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) (cells[z * this.nx + x] ??= []).push(i);
    }
    this.start = new Int32Array(this.nx * this.nz + 1);
    const flat: number[] = [];
    for (let c = 0; c < this.nx * this.nz; c++) {
      this.start[c] = flat.length;
      if (cells[c]) flat.push(...cells[c]);
    }
    this.start[this.nx * this.nz] = flat.length;
    this.items = Int32Array.from(flat);
  }

  private cx(x: number): number {
    const c = Math.floor((x - this.minX) / CELL);
    return c < 0 ? 0 : c >= this.nx ? this.nx - 1 : c;
  }

  private cz(z: number): number {
    const c = Math.floor((z - this.minZ) / CELL);
    return c < 0 ? 0 : c >= this.nz ? this.nz - 1 : c;
  }

  /** Pushes the point sideways out of anything it overlaps. */
  resolve(position: THREE.Vector3, radius: number): boolean {
    let moved = false;
    const d = this.data;
    // Two passes settle corners between neighbouring props.
    for (let pass = 0; pass < 2; pass++) {
      let again = false;
      const x0 = this.cx(position.x - radius);
      const x1 = this.cx(position.x + radius);
      const z0 = this.cz(position.z - radius);
      const z1 = this.cz(position.z + radius);
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const cell = z * this.nx + x;
          for (let k = this.start[cell]; k < this.start[cell + 1]; k++) {
            const i = this.items[k];
            if (position.y > d[i + 6] || position.y < d[i + 5] - 1.5) continue;
            const ex = d[i + 2] - d[i];
            const ez = d[i + 3] - d[i + 1];
            const len2 = ex * ex + ez * ez;
            let t = len2 > 0 ? ((position.x - d[i]) * ex + (position.z - d[i + 1]) * ez) / len2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            let dx = position.x - (d[i] + ex * t);
            let dz = position.z - (d[i + 1] + ez * t);
            const reach = d[i + 4] + radius;
            const dist2 = dx * dx + dz * dz;
            if (dist2 >= reach * reach) continue;
            let dist = Math.sqrt(dist2);
            if (dist < 1e-4) {
              // Dead centre: leave across the wall, or along +X for a circle.
              const len = Math.sqrt(len2) || 1;
              dx = len2 > 0 ? ez / len : 1;
              dz = len2 > 0 ? -ex / len : 0;
              dist = 1;
              position.x += dx * reach;
              position.z += dz * reach;
            } else {
              position.x += (dx / dist) * (reach - dist);
              position.z += (dz / dist) * (reach - dist);
            }
            moved = again = true;
          }
        }
      }
      if (!again) break;
    }
    return moved;
  }

  /** True when nothing solid lies within `radius` of the point. */
  isFree(x: number, z: number, radius: number): boolean {
    const d = this.data;
    const x1 = this.cx(x + radius);
    const z1 = this.cz(z + radius);
    for (let cz = this.cz(z - radius); cz <= z1; cz++) {
      for (let cx = this.cx(x - radius); cx <= x1; cx++) {
        const cell = cz * this.nx + cx;
        for (let k = this.start[cell]; k < this.start[cell + 1]; k++) {
          const i = this.items[k];
          const ex = d[i + 2] - d[i];
          const ez = d[i + 3] - d[i + 1];
          const len2 = ex * ex + ez * ez;
          let t = len2 > 0 ? ((x - d[i]) * ex + (z - d[i + 1]) * ez) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          if (Math.hypot(x - d[i] - ex * t, z - d[i + 1] - ez * t) < d[i + 4] + radius) return false;
        }
      }
    }
    return true;
  }
}
