/**
 * Campfires: a flame drawn by a shader on an upright card that turns to the viewer,
 * plus smoke. The world marks the places (`campfire` features) and owns the point
 * light; everything one sees burning comes from here.
 */
import * as THREE from 'three';
import { smoothstep } from '../core/noise';
import type { GameContext } from '../core/types';
import { detailIndex } from './detailTextures';
import { GLOBALS_GLSL, globals } from './shared';

const REACH = 90;
const SLOTS = 2;

const VERTEX = /* glsl */ `
varying vec2 vQ;
varying float vNear;
void main() {
	// Upright card: turns around the vertical axis only.
	vec3 at = modelMatrix[ 3 ].xyz;
	vec3 toEye = cameraPosition - at;
	vec2 side = normalize( vec2( toEye.z, - toEye.x ) + 1e-4 );
	vec3 world = at + vec3( side.x, 0.0, side.y ) * position.x * 0.62;
	world.y += ( position.y * 0.5 + 0.5 ) * 1.55;
	// A little towards the viewer, so the logs do not cut the flame flat.
	world += normalize( toEye ) * 0.22;
	vec4 view = viewMatrix * vec4( world, 1.0 );
	vQ = position.xy;
	vNear = smoothstep( 0.6, 1.6, - view.z );
	gl_Position = projectionMatrix * view;
}
`;

const FRAGMENT = /* glsl */ `
${GLOBALS_GLSL}
uniform highp sampler2DArray tDetail;
uniform float uSeed;
uniform float uFade;
varying vec2 vQ;
varying float vNear;
float noise( vec2 p ) { return texture( tDetail, vec3( p, ${detailIndex('cloud')}.0 ) ).a; }
void main() {
	float t = skTime + uSeed * 13.0;
	float h = vQ.y * 0.5 + 0.5;
	// The column sways as a whole, the more the higher.
	float x = vQ.x + ( noise( vec2( t * 0.09, uSeed ) ) - 0.5 ) * 1.1 * h * h + uSk[5].x * uSk[4].w * h * h * 0.25;
	// Two octaves rushing upwards tear the edge into tongues.
	float n1 = noise( vec2( x * 0.22 + uSeed, h * 0.24 - t * 0.33 ) );
	float n2 = noise( vec2( x * 0.55 - uSeed, h * 0.5 - t * 0.71 ) );
	float n = n1 * 0.65 + n2 * 0.35;
	float width = mix( 0.62, 0.06, pow( h, 0.8 ) ) * smoothstep( -0.03, 0.1, h );
	float body = 1.0 - smoothstep( 0.0, 1.0, abs( x ) / max( width * 1.5, 0.02 ) );
	float flame = body - ( 0.62 - n ) * ( 0.7 + h * 2.0 ) - h * 0.22;
	float a = smoothstep( 0.0, 0.32, flame );
	// No loose scraps beside the fire.
	a *= smoothstep( 0.02, 0.35, body );
	if ( a < 0.004 ) discard;
	// Hot and pale in the heart, orange, then sooty red at the tips.
	float heat = clamp( flame * 1.35 + ( 1.0 - h ) * 0.22, 0.0, 1.0 );
	vec3 color = mix( vec3( 1.5, 0.16, 0.012 ), vec3( 2.9, 0.82, 0.09 ), smoothstep( 0.05, 0.45, heat ) );
	color = mix( color, vec3( 4.4, 2.3, 0.62 ), smoothstep( 0.55, 1.1, heat ) );
	// Thin blue-dark root where the gas has not caught yet.
	color *= smoothstep( 0.0, 0.1, h );
	a *= uFade * vNear;
	// Mostly light, a little body: flames cover what is behind them only partly.
	gl_FragColor = vec4( color * a * uSk[6].w, a * 0.45 );
}
`;

export class FireSystem {
  readonly objects: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];
  /** The nearest fire, for hot air on screen. */
  readonly heat = { at: new THREE.Vector3(), strength: 0 };
  private readonly geometry = new THREE.PlaneGeometry(2, 2);
  private readonly near: { at: THREE.Vector3; distance: number }[] = [];
  private smokeClock = 0;
  private readonly smokeAt = new THREE.Vector3();
  private readonly smokeOpts = { count: 1, scale: 1 };

  constructor(
    private readonly ctx: GameContext,
    detail: THREE.IUniform<THREE.DataArrayTexture>,
  ) {
    for (let i = 0; i < SLOTS; i++) {
      const mesh = new THREE.Mesh(
        this.geometry,
        new THREE.ShaderMaterial({
          name: 'render.fire',
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: { uSk: { value: globals }, tDetail: detail, uSeed: { value: i * 0.37 + 0.11 }, uFade: { value: 1 } },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
          toneMapped: false,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
        }),
      );
      mesh.name = 'fire';
      mesh.frustumCulled = false;
      mesh.renderOrder = 19;
      mesh.visible = false;
      this.objects.push(mesh);
    }
  }

  update(dt: number, camera: THREE.Camera, smoke: (at: THREE.Vector3, opts: { count: number; scale: number }) => void): void {
    const features = this.ctx.world?.features;
    this.near.length = 0;
    this.heat.strength = 0;
    if (features) {
      for (const feature of features) {
        if (feature.kind !== 'campfire') continue;
        const distance = feature.position.distanceTo(camera.position);
        if (distance < REACH) this.near.push({ at: feature.position, distance });
      }
      this.near.sort((a, b) => a.distance - b.distance);
    }
    this.objects.forEach((mesh, i) => {
      const fire = this.near[i];
      mesh.visible = !!fire;
      if (!fire) return;
      mesh.position.copy(fire.at);
      mesh.position.y += 0.1;
      mesh.updateMatrixWorld();
      mesh.material.uniforms.uFade.value = 1 - smoothstep(REACH - 25, REACH, fire.distance);
    });
    const first = this.near[0];
    if (!first) return;
    this.heat.at.copy(first.at);
    this.heat.strength = 1 - smoothstep(14, 26, first.distance);
    this.smokeClock -= dt;
    if (this.smokeClock <= 0 && dt > 0 && first.distance < 50) {
      this.smokeClock = 0.34;
      smoke(this.smokeAt.copy(first.at).setY(first.at.y + 1.35), this.smokeOpts);
    }
  }

  dispose(): void {
    for (const mesh of this.objects) {
      mesh.removeFromParent();
      mesh.material.dispose();
    }
    this.geometry.dispose();
  }
}
