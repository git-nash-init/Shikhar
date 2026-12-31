/** Pictures of the real figures for menus: rendered once, off screen, kept as image addresses. */
import * as THREE from 'three';
import type { CharacterId, ExpressionId, GameContext, NpcId } from '../core/types';
import { DogRig } from './dogRig';
import { detailFor, type FigureMaterials } from './figure';
import { HumanRig } from './humanRig';
import { getHumanSpec } from './skeleton';

export type PortraitId = CharacterId | NpcId;

export const PORTRAIT_SIZE = 192;
/** Sizes are rounded up to steps, so near misses share a picture. */
export const portraitSize = (size: number | undefined): number => Math.min(512, Math.max(64, Math.ceil((size && size > 0 ? size : PORTRAIT_SIZE) / 32) * 32));
export const portraitKey = (id: PortraitId, expression: ExpressionId | undefined, size: number | undefined): string => `${id}|${expression ?? 'calm'}|${portraitSize(size)}`;

const TONE = /* glsl */ `
	uniform sampler2D uImage;
	varying vec2 vUv;
	void main() {
		vec4 s = texture2D( uImage, vUv );
		vec3 c = s.rgb / max( s.a, 1e-3 );
		c = clamp( ( c * ( 2.51 * c + 0.03 ) ) / ( c * ( 2.43 * c + 0.59 ) + 0.14 ), 0.0, 1.0 );
		c = mix( c * 12.92, 1.055 * pow( max( c, vec3( 1e-5 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
		gl_FragColor = vec4( c, clamp( s.a, 0.0, 1.0 ) );
	}`;

export class Portraits {
  private pictures = new Map<string, string>();
  private stage: {
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    flat: THREE.Camera;
  } | null = null;

  constructor(private ctx: GameContext, private materials: () => FigureMaterials) {}

  get(id: PortraitId, opts: { size?: number; expression?: ExpressionId } = {}): string | null {
    const key = portraitKey(id, opts.expression, opts.size);
    const known = this.pictures.get(key);
    if (known) return known;
    const { ctx } = this;
    const state = ctx.flow.state;
    // Building a figure takes longer than a frame: never while someone is playing.
    if (state === 'run' || state === 'paused' || state === 'boot' || typeof document === 'undefined' || !ctx.render.renderer) return null;
    try {
      const made = this.render(id, opts.expression ?? 'calm', portraitSize(opts.size));
      if (made) this.pictures.set(key, made);
      return made;
    } catch (error) {
      console.warn('[player] portrait failed', error);
      return null;
    }
  }

  private setStage() {
    if (this.stage) return this.stage;
    const scene = new THREE.Scene();
    // Warm key from the upper left, cool fill, two rims to lift dark hair off dark panels.
    const key = new THREE.DirectionalLight(0xffe2c0, 3.0);
    key.position.set(-1.5, 1.5, 2.4);
    const fill = new THREE.DirectionalLight(0x9fc0ea, 0.95);
    fill.position.set(2.4, 0.3, 1.7);
    const rim = new THREE.DirectionalLight(0xcfe4ff, 3.4);
    rim.position.set(1.7, 1.3, -2.1);
    const back = new THREE.DirectionalLight(0xffc890, 1.7);
    back.position.set(-2.2, 0.8, -1.7);
    scene.add(new THREE.HemisphereLight(0xcfdcf0, 0x5a4a40, 1.35), key, fill, rim, back);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uImage: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: TONE,
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.NoBlending, toneMapped: false,
    }));
    quad.frustumCulled = false;
    this.stage = { scene, camera: new THREE.PerspectiveCamera(20, 1, 0.1, 20), quad, flat: new THREE.Camera() };
    return this.stage;
  }

  private render(id: PortraitId, expression: ExpressionId, size: number): string | null {
    const { scene, camera, quad, flat } = this.setStage();
    const { renderer } = this.ctx.render;
    // The detail the camp uses for the climber on show, so both share one sculpted figure.
    const detail = Math.max(0.72, detailFor(this.ctx, true));
    const rig = id === 'sheru' ? new DogRig(this.materials(), detail) : new HumanRig(id, this.materials(), detail, 'none');
    const wide = size * 2;
    const large = new THREE.WebGLRenderTarget(wide, wide, { type: renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType });
    const small = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear, tone: renderer.toneMapping };
    const shadows = renderer.shadowMap.autoUpdate;
    try {
      // Turned away a little; the dog less, so that its tail stays behind its head.
      rig.object.rotation.y = id === 'sheru' ? -0.13 : -0.42;
      const eye = new THREE.Vector3();
      if (rig instanceof HumanRig) {
        const s = getHumanSpec(rig.id).scale;
        camera.fov = 15.5;
        camera.position.set(-0.008, 1.62 * s, 1.95);
        camera.lookAt(-0.008, 1.605 * s, 0);
      } else {
        camera.fov = 19;
        camera.position.set(-0.02, 1.0, 2.5);
        camera.lookAt(-0.07, 0.86, 0.3);
      }
      eye.copy(camera.position);
      camera.updateProjectionMatrix();
      rig.setExpression(expression);
      rig.setGaze(eye);
      // Let the pose, the gaze and the springs settle; stops between blinks.
      for (let i = 0; i < 40; i++) rig.update(1 / 30);
      rig.settle();
      rig.update(1 / 240);
      rig.object.traverse((o) => {
        o.receiveShadow = false;
        o.castShadow = false;
      });
      scene.add(rig.object);
      renderer.shadowMap.autoUpdate = false;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(large);
      renderer.render(scene, camera);
      quad.material.uniforms.uImage.value = large.texture;
      renderer.setRenderTarget(small);
      renderer.render(quad, flat);
      const pixels = new Uint8Array(size * size * 4);
      renderer.readRenderTargetPixels(small, 0, 0, size, size, pixels);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const g = canvas.getContext('2d');
      if (!g) return null;
      const image = g.createImageData(size, size);
      // WebGL rows run bottom to top.
      for (let y = 0; y < size; y++) image.data.set(pixels.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
      g.putImageData(image, 0, 0);
      return canvas.toDataURL('image/png');
    } finally {
      rig.dispose();
      quad.material.uniforms.uImage.value = null;
      large.dispose();
      small.dispose();
      renderer.shadowMap.autoUpdate = shadows;
      renderer.toneMapping = before.tone;
      renderer.autoClear = before.autoClear;
      renderer.setClearColor(before.color, before.alpha);
      renderer.setRenderTarget(before.target);
    }
  }

  dispose(): void {
    this.pictures.clear();
    this.stage?.quad.geometry.dispose();
    this.stage?.quad.material.dispose();
    this.stage = null;
  }
}
