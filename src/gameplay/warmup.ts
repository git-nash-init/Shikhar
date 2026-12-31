/**
 * Shows everything under a group to the renderer once, behind the loading screen, so that no shader,
 * buffer or texture is first used in the middle of play. The renderer compiles the materials of the
 * whole scene by itself when a run begins; the shadow versions of the shaders and everything that
 * lives in graphics memory only come with the first real draw, and this is that draw.
 *
 * `show` goes at the end of the first update of a run and `restore` at the start of the next one:
 * for the frame in between every object is drawn, cut down to a single triangle, wherever it is.
 */
import * as THREE from 'three';

interface Shown {
  object: THREE.Object3D;
  visible: boolean;
  culled: boolean;
  cast: boolean;
  /** Instances, or -1 for a plain mesh. */
  count: number;
}

export class WarmUp {
  private armed = false;
  private readonly shown: Shown[] = [];
  private readonly ranges = new Map<THREE.BufferGeometry, { start: number; count: number }>();

  /** A run has been built: the next frame shows all of it. */
  arm(): void {
    this.armed = true;
  }

  get pending(): boolean {
    return this.armed;
  }

  show(root: THREE.Object3D): void {
    if (!this.armed) return;
    this.armed = false;
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const instances = object as THREE.InstancedMesh;
      this.shown.push({ object, visible: object.visible, culled: object.frustumCulled, cast: object.castShadow, count: instances.isInstancedMesh ? instances.count : -1 });
      object.visible = true;
      object.frustumCulled = false;
      if (!mesh.isMesh) return;
      if (instances.isInstancedMesh) instances.count = Math.min(1, instances.instanceMatrix.count);
      const { geometry } = mesh;
      if (this.ranges.has(geometry)) return;
      this.ranges.set(geometry, { start: geometry.drawRange.start, count: geometry.drawRange.count });
      geometry.setDrawRange(geometry.drawRange.start, 3);
    });
  }

  restore(): void {
    if (this.shown.length === 0) return;
    for (const s of this.shown) {
      s.object.visible = s.visible;
      s.object.frustumCulled = s.culled;
      s.object.castShadow = s.cast;
      if (s.count >= 0) (s.object as THREE.InstancedMesh).count = s.count;
    }
    for (const [geometry, range] of this.ranges) geometry.setDrawRange(range.start, range.count);
    this.shown.length = 0;
    this.ranges.clear();
  }

  clear(): void {
    this.restore();
    this.armed = false;
  }
}
