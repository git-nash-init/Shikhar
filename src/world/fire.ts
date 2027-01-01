/** Live flames for the nearest camp fire: licks of fire on cards that turn to the viewer, embers and one light. */
import * as THREE from 'three';
import { clamp } from '../core/noise';
import type { GameContext } from '../core/types';

const CARDS = [
  // x, z, width, height, phase
  [0, 0, 0.72, 1.12, 0], [0.17, 0.09, 0.46, 0.74, 2.1], [-0.18, 0.06, 0.48, 0.66, 4.4], [0.03, -0.16, 0.5, 0.86, 6.8],
] as const;

export class Fire {
  readonly group = new THREE.Group();
  private material: THREE.MeshBasicMaterial;
  private geometry: THREE.BufferGeometry;
  private time = { value: 0 };
  private emberClock = 0;
  private ember = new THREE.Vector3();

  constructor(private ctx: GameContext, private fires: readonly THREE.Vector3[], private light: THREE.PointLight | null) {
    const position: number[] = [];
    const uv: number[] = [];
    const phase: number[] = [];
    const index: number[] = [];
    CARDS.forEach(([x, z, w, h, p], i) => {
      position.push(x - w / 2, 0, z, x + w / 2, 0, z, x + w / 2, h, z, x - w / 2, h, z);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      phase.push(p, p, p, p);
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    this.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    this.geometry.setIndex(index);
    this.material = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uFire = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'attribute float aPhase;\nvarying vec3 vFire;\nvoid main() {\n\tvFire = vec3( uv, aPhase );');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `uniform float uFire;
varying vec3 vFire;
float fHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
float fNoise( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( fHash( i ), fHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( fHash( i + vec2( 0.0, 1.0 ) ), fHash( i + vec2( 1.0 ) ), f.x ), f.y );
}
void main() {`)
        .replace('#include <opaque_fragment>', `
	float up = vFire.y;
	float t = uFire + vFire.z;
	vec2 q = vec2( vFire.x * 3.2 + vFire.z * 7.0, up * 2.6 - t * 2.1 );
	float n = fNoise( q ) * 0.62 + fNoise( q * 2.3 + 4.0 ) * 0.38;
	// The column narrows as it climbs and is pulled about by the noise.
	float x = ( vFire.x - 0.5 ) * 2.0 + ( n - 0.5 ) * 1.1 * up;
	float body = 1.0 - abs( x ) / ( 0.95 * pow( 1.0 - up, 0.7 ) * smoothstep( -0.12, 0.16, up ) + 0.02 );
	float heat = clamp( body * 1.25 + ( n - 0.62 ) * ( 0.7 + 1.9 * up ), 0.0, 1.0 );
	heat *= smoothstep( 0.0, 0.07, up );
	vec3 fire = mix( vec3( 0.75, 0.07, 0.0 ), vec3( 1.5, 0.36, 0.03 ), smoothstep( 0.08, 0.5, heat ) );
	fire = mix( fire, vec3( 1.9, 0.95, 0.22 ), smoothstep( 0.6, 1.0, heat ) );
	outgoingLight = fire;
	diffuseColor.a = smoothstep( 0.02, 0.5, heat ) * 0.6;
	#include <opaque_fragment>`);
    };
    this.material.customProgramCacheKey = () => 'shikhar-fire';
    // `uv` is only declared when a map is used.
    this.material.defines = { USE_UV: '' };
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.name = 'flames';
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.group.visible = false;
  }

  update(dt: number, focus: THREE.Vector3): void {
    let best = 100;
    let at: THREE.Vector3 | null = null;
    for (const fire of this.fires) {
      const d = fire.distanceTo(focus);
      if (d < best) {
        best = d;
        at = fire;
      }
    }
    this.group.visible = at !== null;
    if (!at) {
      if (this.light) this.light.intensity = 0;
      return;
    }
    this.time.value = (this.time.value + dt) % 600;
    const t = this.time.value;
    const pulse = 0.86 + 0.09 * Math.sin(t * 11) + 0.08 * Math.sin(t * 17.3 + 1);
    const { camera } = this.ctx.render;
    this.group.position.set(at.x, at.y + 0.08, at.z);
    this.group.rotation.y = Math.atan2(camera.position.x - at.x, camera.position.z - at.z);
    this.group.scale.set(1, 0.92 + pulse * 0.12, 1);
    if (this.light) {
      this.light.position.set(at.x + 0.06 * Math.sin(t * 9), at.y + 0.9, at.z + 0.06 * Math.cos(t * 7));
      this.light.intensity = 26 * pulse * clamp((90 - best) / 20, 0, 1);
    }
    this.emberClock -= dt;
    if (this.emberClock <= 0 && best < 45) {
      this.emberClock = 0.22;
      this.ctx.render.spawnParticles('embers', this.ember.set(at.x, at.y + 0.55, at.z), { count: 2, scale: 0.6 });
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    if (this.light) this.light.intensity = 0;
  }
}
