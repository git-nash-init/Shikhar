/**
 * Small corrections to what other modules put into the scene, so three does not do the
 * same work twice every frame. Runs behind the loading screen and now and then after.
 *
 *  - A material shared by instanced, skinned and plain meshes makes three look its
 *    program up again (a long string built from ninety settings) at every change-over.
 *    The shadow pass uses one material for everything, so that is most of its time:
 *    here each kind of mesh gets its own.
 *  - A transparent, double-sided material is drawn twice and looked up twice per frame.
 *  - On the low tier point lights are taken out of three's hands and folded into the
 *    shared uniforms, so lighting a lantern does not rebuild every shader.
 */
import * as THREE from 'three';
import { G, globals, isLite } from './shared';

/** A layer no camera looks at: three then leaves the light out. */
const HIDDEN_LAYER = 31;

export class SceneCare {
  readonly lights: THREE.PointLight[] = [];
  /** The lamp written last, or null. */
  lamp: THREE.PointLight | null = null;
  private readonly depth: Partial<Record<'instanced' | 'coloured' | 'skinned', THREE.MeshDepthMaterial>> = {};
  private readonly at = new THREE.Vector3();

  scan(scene: THREE.Scene): void {
    this.lights.length = 0;
    scene.traverse(this.visit);
  }

  private readonly visit = (object: THREE.Object3D): void => {
    if ((object as THREE.PointLight).isPointLight) {
      this.lights.push(object as THREE.PointLight);
      object.layers.set(isLite() ? HIDDEN_LAYER : 0);
      return;
    }
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const { material } = mesh;
    if (Array.isArray(material)) for (const one of material) this.tend(one);
    else this.tend(material);
    if (mesh.customDepthMaterial || Array.isArray(material)) return;
    // Cut-out materials already get a depth material each from three.
    if (material.alphaTest > 0 || material.alphaToCoverage) return;
    const copies = mesh as THREE.InstancedMesh;
    const kind = copies.isInstancedMesh ? (copies.instanceColor ? 'coloured' : 'instanced') : (mesh as THREE.SkinnedMesh).isSkinnedMesh ? 'skinned' : null;
    if (kind) mesh.customDepthMaterial = this.depth[kind] ??= new THREE.MeshDepthMaterial();
  };

  private tend(material: THREE.Material): void {
    if (material.transparent && material.side === THREE.DoubleSide && !material.forceSinglePass) material.forceSinglePass = true;
  }

  /** Drops the compiled programs of everything in the scene; they are built again when next drawn. */
  rebuild(scene: THREE.Scene): void {
    scene.traverse((object) => {
      const { material } = object as THREE.Mesh;
      if (!material) return;
      for (const one of Array.isArray(material) ? material : [material]) THREE.Material.prototype.dispose.call(one);
    });
  }

  /** Low tier: writes the lamp that lights the most around the camera's subject into the shared uniforms. */
  updateLamp(camera: THREE.PerspectiveCamera, lightScale: number): void {
    globals[G.lamp + 3] = 0;
    this.lamp = null;
    if (!isLite()) return;
    let best: THREE.PointLight | null = null;
    let most = 0.02;
    for (const light of this.lights) {
      if (light.intensity <= 0.01 || !light.visible || !light.parent) continue;
      this.at.setFromMatrixPosition(light.matrixWorld);
      const share = light.intensity / (4 + this.at.distanceToSquared(camera.position));
      if (share <= most) continue;
      most = share;
      best = light;
    }
    if (!best) return;
    this.lamp = best;
    this.at.setFromMatrixPosition(best.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    globals[G.lamp] = this.at.x;
    globals[G.lamp + 1] = this.at.y;
    globals[G.lamp + 2] = this.at.z;
    globals[G.lamp + 3] = 1 / Math.max(1, best.distance > 0 ? best.distance * best.distance : 400);
    const power = best.intensity * lightScale * (1 / Math.PI);
    globals[G.lampColor] = best.color.r * power;
    globals[G.lampColor + 1] = best.color.g * power;
    globals[G.lampColor + 2] = best.color.b * power;
  }

  dispose(): void {
    for (const material of Object.values(this.depth)) material?.dispose();
  }
}

const depthBand = (z: number) => (z < 14 ? 0 : z < 60 ? 1 : 2);

/**
 * Order of solid objects: near ones first so they hide what is behind them, but within a
 * band of distance by material and kind of mesh, so programs change as rarely as possible.
 * Cut-out leaves and grass come last: a chip cannot reject hidden pixels while it draws them.
 */
export function sortSolid(a: THREE.RenderItem, b: THREE.RenderItem): number {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  const cut = (a.material.alphaTest > 0 ? 1 : 0) - (b.material.alphaTest > 0 ? 1 : 0);
  if (cut) return cut;
  const band = depthBand(a.z) - depthBand(b.z);
  if (band) return band;
  if (a.material.id !== b.material.id) return a.material.id - b.material.id;
  const kind = kindOf(a.object) - kindOf(b.object);
  return kind || a.z - b.z || a.id - b.id;
}

function kindOf(object: THREE.Object3D): number {
  const mesh = object as THREE.InstancedMesh & THREE.SkinnedMesh;
  return mesh.isInstancedMesh ? (mesh.instanceColor ? 2 : 1) : mesh.isSkinnedMesh ? 3 : 0;
}

/**
 * Draws every object once, seen or not, into a corner of the target: afterwards all shaders
 * are linked and all meshes and textures are on the graphics chip, so nothing stalls later.
 */
export function drawEverything(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget): void {
  const shown: THREE.Object3D[] = [];
  const hidden: THREE.Object3D[] = [];
  const unculled: THREE.Object3D[] = [];
  const visit = (object: THREE.Object3D, inside: boolean) => {
    const off = inside || !object.visible;
    if ((object as THREE.Light).isLight) {
      // Lights decide which shader variants exist: they stay exactly as they are.
      if (inside && object.visible) {
        object.visible = false;
        hidden.push(object);
      }
    } else if (!object.visible) {
      object.visible = true;
      shown.push(object);
    }
    if (object.frustumCulled) {
      object.frustumCulled = false;
      unculled.push(object);
    }
    for (const child of object.children) visit(child, off);
  };
  visit(scene, false);
  scene.updateMatrixWorld();
  try {
    target.viewport.set(0, 0, 8, 8);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  } finally {
    target.viewport.set(0, 0, target.width, target.height);
    for (const object of shown) object.visible = false;
    for (const object of hidden) object.visible = true;
    for (const object of unculled) object.frustumCulled = true;
  }
}
