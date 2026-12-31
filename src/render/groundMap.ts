/**
 * Ground height around the camera as a small texture, so mist can thin out before it
 * touches the ground. Filled a few rows per frame and swapped when complete.
 */
import * as THREE from 'three';

const SIZE = 40;

export class GroundMap {
  readonly texture: THREE.IUniform<THREE.DataTexture>;
  /** Centre x, centre z, metres per side, base height. */
  readonly place: THREE.IUniform<THREE.Vector4> = { value: new THREE.Vector4(0, 0, 84, -1e4) };
  private readonly work = new Float32Array(SIZE * SIZE);
  private readonly next = new THREE.Vector4();
  private row = SIZE;
  /** Rows of heights asked from the world per frame. */
  rowsPerFrame = 2;

  constructor(private readonly groundAt: (x: number, z: number) => number) {
    const texture = new THREE.DataTexture(new Uint16Array(SIZE * SIZE), SIZE, SIZE, THREE.RedFormat, THREE.HalfFloatType);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.name = 'render.ground';
    this.texture = { value: texture };
  }

  update(camera: THREE.Vector3, active: boolean): void {
    if (!active) return;
    const side = this.place.value.z;
    const fresh = this.place.value.w === -1e4 || Math.hypot(camera.x - this.place.value.x, camera.z - this.place.value.y) > side * 0.5;
    if (this.row >= SIZE) {
      this.row = 0;
      this.next.set(camera.x, camera.z, side, camera.y);
    }
    const end = fresh ? SIZE : Math.min(SIZE, this.row + this.rowsPerFrame);
    if (fresh) {
      this.row = 0;
      this.next.set(camera.x, camera.z, side, camera.y);
    }
    for (; this.row < end; this.row++) {
      const z = this.next.y + ((this.row + 0.5) / SIZE - 0.5) * side;
      for (let i = 0; i < SIZE; i++) {
        const y = this.groundAt(this.next.x + ((i + 0.5) / SIZE - 0.5) * side, z);
        this.work[this.row * SIZE + i] = Number.isFinite(y) ? y - this.next.w : -50;
      }
    }
    if (this.row < SIZE) return;
    const data = this.texture.value.image.data as Uint16Array;
    for (let i = 0; i < data.length; i++) data[i] = THREE.DataUtils.toHalfFloat(this.work[i]);
    this.texture.value.needsUpdate = true;
    this.place.value.copy(this.next);
  }

  dispose(): void {
    this.texture.value.dispose();
  }
}
