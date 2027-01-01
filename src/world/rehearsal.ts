/**
 * Shows the renderer everything a place holds before the player sees it. A
 * mesh that first appears in the middle of a walk makes the driver compile its
 * shader (and the one for its shadow) and send its buffers right then, which is
 * felt as a hitch. So behind the loading screen every mesh is submitted once,
 * wherever the camera looks. Copies that are not there yet count zero, so they
 * cost a set-up but no triangles.
 */
import * as THREE from 'three';

/** Gives up waiting for a shadow pass after this many pictures. */
const PATIENCE = 6;

export class Rehearsal {
  /** Still showing everything. */
  active = true;
  private hidden: THREE.Object3D[] = [];
  private culled: THREE.Object3D[] = [];
  private pictures = 0;
  private shadows = 0;
  private probe: THREE.Mesh;

  /** `skip` looks after its own first showing. */
  constructor(private root: THREE.Object3D, private skip: THREE.Object3D, material: THREE.Material) {
    // A triangle without a size that tells when a picture and its shadows have really been drawn.
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(9), 3));
    this.probe = new THREE.Mesh(geometry, material);
    this.probe.name = 'rehearsal';
    this.probe.castShadow = true;
    this.probe.frustumCulled = false;
    this.probe.matrixAutoUpdate = false;
    this.probe.onAfterRender = () => { this.pictures++; };
    this.probe.onAfterShadow = () => { this.shadows++; };
    root.add(this.probe);
  }

  /** Before the world decides what is in view: puts everything back as it left it. */
  before(): void {
    for (const node of this.hidden) node.visible = false;
    for (const node of this.culled) node.frustumCulled = true;
    this.hidden.length = 0;
    this.culled.length = 0;
    if ((this.pictures > 0 && this.shadows > 0) || this.pictures >= PATIENCE) this.end();
  }

  /** After it has decided: shows all the rest as well. */
  after(): void {
    if (this.active) this.show(this.root);
  }

  private show(node: THREE.Object3D): void {
    if (node === this.skip || (node as THREE.Light).isLight) return;
    if (!node.visible) {
      node.visible = true;
      this.hidden.push(node);
    }
    if ((node as THREE.Mesh).isMesh && node.frustumCulled) {
      node.frustumCulled = false;
      this.culled.push(node);
    }
    for (const child of node.children) this.show(child);
  }

  end(): void {
    if (!this.active) return;
    this.active = false;
    this.probe.removeFromParent();
    this.probe.geometry.dispose();
  }
}
