/**
 * Pictures of the real figures for menus: rendered once, off screen, kept as image
 * addresses. The ones the camp is about to show are made ahead of time in small steps,
 * one per frame, so asking for them later costs nothing.
 */
import * as THREE from 'three';
import type { CharacterId, ExpressionId, GameContext, NpcId } from '../core/types';
import { DogRig } from './dogRig';
import { gradeFor, type FigureMaterials } from './figure';
import { HumanRig } from './humanRig';
import { sculptSteps } from './modelCache';
import { PLAIN, outfitOf, type Outfit } from './outfit';
import { getHumanSpec } from './skeleton';

export type PortraitId = CharacterId | NpcId;

export const PORTRAIT_SIZE = 192;
/** Sizes are rounded up to steps, so near misses share a picture. */
export const portraitSize = (size: number | undefined): number => Math.min(512, Math.max(64, Math.ceil((size && size > 0 ? size : PORTRAIT_SIZE) / 32) * 32));
export const portraitKey = (id: PortraitId, expression: ExpressionId | undefined, size: number | undefined): string => `${id}|${expression ?? 'calm'}|${portraitSize(size)}`;

/** Seconds of quiet at camp before pictures are made ahead, and the size the roster uses. */
const SETTLE = 1.5;
const ROSTER_SIZE = 160;
const RUN_SIZE = 128;

interface Job {
  id: PortraitId;
  expression?: ExpressionId;
  size: number;
}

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

  private work: Generator<void, void> | null = null;
  private quiet = 0;
  private busy = false;
  private gone = false;

  constructor(private ctx: GameContext, private materials: () => FigureMaterials) {}

  /** Climbers are pictured in what they wear; the people of the camp never change. */
  private wear(id: PortraitId): Outfit {
    return id === 'pema' || id === 'tenzin' || id === 'sheru' ? PLAIN : outfitOf(this.ctx);
  }

  private keyOf(id: PortraitId, expression: ExpressionId | undefined, size: number | undefined): string {
    return `${portraitKey(id, expression, size)}|${this.wear(id).key}`;
  }

  /** What the camp screens will ask for: the roster, then the chosen climber for the trail. */
  private next(): Job | null {
    const chosen = this.ctx.save.data.selectedCharacter;
    const roster: Job[] = (['tara', 'dorje', 'kabir', 'meher'] as const).map((id) => ({ id, size: ROSTER_SIZE }));
    roster.push({ id: chosen, size: RUN_SIZE, expression: 'neutral' }, { id: chosen, size: RUN_SIZE });
    return roster.find((job) => !this.pictures.has(this.keyOf(job.id, job.expression, job.size))) ?? null;
  }

  /** Called every frame at camp: does one small piece of the next picture. */
  prepare(dt: number): void {
    const state = this.ctx.flow.state;
    if (this.busy || typeof document === 'undefined' || !this.ctx.render.renderer) return;
    if (state !== 'camp' && state !== 'menu') {
      this.quiet = 0;
      this.work = null;
      return;
    }
    this.quiet += dt;
    if (this.quiet < SETTLE) return;
    if (!this.work) {
      const job = this.next();
      if (!job) {
        // Everything is there; look again in a while, in case another climber is chosen.
        this.quiet = SETTLE - 1;
        return;
      }
      this.work = this.make(job);
    }
    try {
      if (this.work.next().done) this.work = null;
    } catch (error) {
      console.warn('[player] portrait failed', error);
      this.work = null;
      this.quiet = -60;
    }
  }

  private *make(job: Job): Generator<void, void> {
    if (job.id !== 'sheru') yield* sculptSteps(job.id, gradeFor(this.ctx, 'close'), this.wear(job.id));
    yield;
    const key = this.keyOf(job.id, job.expression, job.size);
    if (this.pictures.has(key)) return;
    // The picture's light needs its own shader: let the driver build it on the side.
    const { scene, camera } = this.setStage();
    if (!this.compiled) {
      this.compiled = true;
      const rig = new HumanRig('tara', this.materials(), gradeFor(this.ctx, 'close'), 'none');
      rig.object.traverse((o) => { o.receiveShadow = false; });
      scene.add(rig.object);
      this.busy = true;
      const over = (): void => {
        this.busy = false;
        rig.dispose();
      };
      void this.ctx.render.renderer.compileAsync(scene, camera).then(over, over);
      yield;
    }
    const made = this.render(job.id, job.expression ?? 'calm', portraitSize(job.size), true);
    if (typeof made === 'string' || !made) return;
    this.busy = true;
    void made.then((url) => {
      if (url && !this.gone) this.pictures.set(key, url);
    }, () => { this.quiet = -60; }).finally(() => { this.busy = false; });
  }
  private compiled = false;

  get(id: PortraitId, opts: { size?: number; expression?: ExpressionId } = {}): string | null {
    const key = this.keyOf(id, opts.expression, opts.size);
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

  private render(id: PortraitId, expression: ExpressionId, size: number): string | null;
  private render(id: PortraitId, expression: ExpressionId, size: number, later: true): Promise<string | null>;
  private render(id: PortraitId, expression: ExpressionId, size: number, later = false): string | null | Promise<string | null> {
    const { scene, camera, quad, flat } = this.setStage();
    const { renderer } = this.ctx.render;
    const rig = id === 'sheru' ? new DogRig(this.materials(), gradeFor(this.ctx, 'close')) : new HumanRig(id, this.materials(), gradeFor(this.ctx, 'close'), 'none', this.wear(id));
    const wide = size * 2;
    const large = new THREE.WebGLRenderTarget(wide, wide, { type: renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType });
    const small = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear, tone: renderer.toneMapping };
    const shadows = renderer.shadowMap.autoUpdate;
    let waiting: Promise<string | null> | null = null;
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
      if (later) {
        // Waits for the graphics chip without holding up the frame.
        waiting = renderer.readRenderTargetPixelsAsync(small, 0, 0, size, size, pixels).then(() => encode(pixels, size));
        return waiting;
      }
      renderer.readRenderTargetPixels(small, 0, 0, size, size, pixels);
      return encode(pixels, size);
    } finally {
      rig.dispose();
      quad.material.uniforms.uImage.value = null;
      large.dispose();
      if (waiting) void waiting.finally(() => small.dispose()).catch(() => {});
      else small.dispose();
      renderer.shadowMap.autoUpdate = shadows;
      renderer.toneMapping = before.tone;
      renderer.autoClear = before.autoClear;
      renderer.setClearColor(before.color, before.alpha);
      renderer.setRenderTarget(before.target);
    }
  }

  dispose(): void {
    this.gone = true;
    this.work = null;
    this.pictures.clear();
    this.stage?.quad.geometry.dispose();
    this.stage?.quad.material.dispose();
    this.stage = null;
  }
}

/** WebGL rows run bottom to top. */
function encode(pixels: Uint8Array, size: number): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const image = g.createImageData(size, size);
  for (let y = 0; y < size; y++) image.data.set(pixels.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  g.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}
