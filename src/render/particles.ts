/**
 * GPU particles in two draw calls.
 *
 * Bursts: a ring buffer of instanced quads. A burst writes its start state once;
 * the vertex shader works out position, size and fade from the age. Weather: a
 * fixed set of quads wrapped inside a box around the camera, moved by one
 * accumulated offset. Nothing is allocated or updated per particle per frame.
 */
import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { ParticleKind } from '../core/types';
import { detailIndex } from './detailTextures';
import type { EnvironmentModel } from './environment';
import { FOG_FUNCTIONS_GLSL, GLOBALS_GLSL, globals } from './shared';

interface BurstSpec {
  count: number;
  /** Seconds. */
  life: [number, number];
  /** Metres at birth and at death. */
  size: [number, number];
  speed: [number, number];
  /** Share of the speed that goes upwards. */
  up: number;
  /** How far the cone opens around `direction` (1 = everywhere). */
  spread: number;
  gravity: number;
  drag: number;
  colors: [number, number];
  alpha: number;
  /** 0 = normal blending, 1 = additive. */
  glow: number;
  /** 0 puff, 1 drop or spark (stretched), 2 shard, 3 round mote */
  shape: 0 | 1 | 2 | 3;
  /** Start radius in metres. */
  radius: number;
}

export const BURSTS: Record<ParticleKind, BurstSpec> = {
  snowPuff: { count: 14, life: [0.5, 1.1], size: [0.12, 0.6], speed: [0.6, 1.9], up: 0.6, spread: 1, gravity: -1.2, drag: 2.6, colors: [0xf4f8ff, 0xd5e2f2], alpha: 0.6, glow: 0, shape: 0, radius: 0.18 },
  dust: { count: 12, life: [0.6, 1.4], size: [0.14, 0.75], speed: [0.5, 1.7], up: 0.5, spread: 1, gravity: 0.15, drag: 2.4, colors: [0xb39f80, 0x8d7b62], alpha: 0.42, glow: 0, shape: 0, radius: 0.2 },
  splash: { count: 26, life: [0.45, 0.95], size: [0.05, 0.09], speed: [2.2, 5], up: 1.3, spread: 0.8, gravity: -9.8, drag: 0.4, colors: [0xeaf6fb, 0xa9d2dc], alpha: 0.85, glow: 0, shape: 1, radius: 0.25 },
  spray: { count: 16, life: [0.5, 1.2], size: [0.12, 0.7], speed: [0.9, 2.4], up: 0.7, spread: 0.8, gravity: -1.6, drag: 1.8, colors: [0xf2fafc, 0xcfe4ea], alpha: 0.36, glow: 0, shape: 0, radius: 0.3 },
  embers: { count: 12, life: [1.2, 2.8], size: [0.045, 0.015], speed: [0.4, 1.3], up: 1.6, spread: 0.6, gravity: 0.9, drag: 0.8, colors: [0xffa040, 0xff5a1c], alpha: 1, glow: 1, shape: 3, radius: 0.3 },
  sparks: { count: 18, life: [0.2, 0.55], size: [0.045, 0.012], speed: [3, 8], up: 0.5, spread: 0.9, gravity: -8, drag: 1.2, colors: [0xffe0a0, 0xff9a3c], alpha: 1, glow: 1, shape: 1, radius: 0.05 },
  hit: { count: 16, life: [0.16, 0.42], size: [0.1, 0.03], speed: [2.5, 6], up: 0.3, spread: 1, gravity: -3, drag: 3, colors: [0xfff1d0, 0xff6a3a], alpha: 0.95, glow: 0.7, shape: 1, radius: 0.08 },
  iceShards: { count: 20, life: [0.5, 1.1], size: [0.13, 0.07], speed: [2, 5.5], up: 0.9, spread: 1, gravity: -9.8, drag: 0.5, colors: [0xd6f3ff, 0x74bfe0], alpha: 0.95, glow: 0.15, shape: 2, radius: 0.2 },
  rockDebris: { count: 18, life: [0.6, 1.3], size: [0.16, 0.1], speed: [1.8, 5], up: 0.9, spread: 1, gravity: -9.8, drag: 0.4, colors: [0x8d857a, 0x544d45], alpha: 1, glow: 0, shape: 2, radius: 0.3 },
  flare: { count: 26, life: [0.35, 1], size: [0.18, 0.5], speed: [0.8, 3.2], up: 0.9, spread: 1, gravity: 0.6, drag: 2.2, colors: [0xff5038, 0xffb070], alpha: 0.75, glow: 0.9, shape: 3, radius: 0.1 },
  wraithMist: { count: 12, life: [0.9, 2], size: [0.35, 1.3], speed: [0.2, 0.9], up: 0.5, spread: 1, gravity: 0.25, drag: 1.4, colors: [0xa6e6ff, 0x5f8fd0], alpha: 0.32, glow: 0.45, shape: 0, radius: 0.45 },
  heal: { count: 18, life: [0.8, 1.6], size: [0.05, 0.09], speed: [0.3, 0.9], up: 1.8, spread: 0.7, gravity: 0.7, drag: 0.9, colors: [0xfff0a8, 0x9ff0a0], alpha: 0.95, glow: 0.9, shape: 3, radius: 0.45 },
};

const QUAD = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);

const SHAPES_GLSL = /* glsl */ `
uniform highp sampler2DArray tDetail;
// Coverage of a soft sprite. seed picks the piece of noise.
float skSprite( float shape, vec2 q, float seed ) {
	float r = length( q );
	if ( shape < 0.5 ) {
		float n = texture( tDetail, vec3( q * 0.16 + seed * vec2( 7.3, 3.1 ), ${detailIndex('cloud')}.0 ) ).a;
		return ( 1.0 - smoothstep( 0.0, 1.0, r + ( n - 0.5 ) * 0.9 ) ) * ( 1.0 - smoothstep( 0.75, 1.0, r ) );
	}
	if ( shape < 1.5 ) return ( 1.0 - smoothstep( 0.2, 1.0, abs( q.x ) ) ) * ( 1.0 - smoothstep( 0.3, 1.0, abs( q.y ) ) );
	if ( shape < 2.5 ) {
		float edge = abs( q.x ) * ( 1.1 + seed * 0.5 ) + abs( q.y ) * ( 0.75 + fract( seed * 7.0 ) * 0.6 );
		return 1.0 - smoothstep( 0.82, 0.95, edge );
	}
	return pow( max( 1.0 - r, 0.0 ), 1.7 );
}
`;

const BURST_VERTEX = /* glsl */ `
attribute vec4 aStart; // position, birth time
attribute vec4 aVelocity; // velocity, life
attribute vec4 aColor; // rgb, alpha
attribute vec4 aMotion; // size at birth, size at death, gravity, drag
attribute vec4 aLook; // shape, glow, seed, unused
uniform float uTime;
varying vec2 vQ;
varying vec4 vColor;
varying vec3 vLook;
varying vec3 vRay;
void main() {
	float age = uTime - aStart.w;
	float life = age / max( aVelocity.w, 1e-3 );
	if ( life < 0.0 || life >= 1.0 ) {
		gl_Position = vec4( 0.0, 0.0, -2.0, 1.0 );
		vQ = vec2( 0.0 ); vColor = vec4( 0.0 ); vLook = vec3( 0.0 ); vRay = vec3( 0.0, 0.0, 1.0 );
		return;
	}
	float drag = aMotion.w;
	float travel = ( 1.0 - exp( - drag * age ) ) / drag;
	vec3 world = aStart.xyz + aVelocity.xyz * travel + vec3( 0.0, 0.5 * aMotion.z * age * age, 0.0 );
	vec3 velocity = aVelocity.xyz * exp( - drag * age ) + vec3( 0.0, aMotion.z * age, 0.0 );
	vec4 view = viewMatrix * vec4( world, 1.0 );
	float size = mix( aMotion.x, aMotion.y, sqrt( life ) );
	vec2 corner = position.xy;
	vec2 offset;
	if ( aLook.x > 0.5 && aLook.x < 1.5 ) {
		// Drops and sparks stretch along their screen-space motion.
		vec2 along = ( viewMatrix * vec4( velocity, 0.0 ) ).xy;
		float speed = length( along );
		vec2 dir = speed > 1e-3 ? along / speed : vec2( 0.0, 1.0 );
		offset = dir * corner.y * size * ( 1.0 + min( speed * 0.55, 5.0 ) ) + vec2( dir.y, - dir.x ) * corner.x * size * 0.6;
	} else {
		float spin = aLook.z * 6.283 + age * ( aLook.x > 1.5 && aLook.x < 2.5 ? 9.0 : 0.8 ) * ( aLook.z - 0.5 );
		offset = mat2( cos( spin ), sin( spin ), - sin( spin ), cos( spin ) ) * corner * size;
	}
	view.xy += offset;
	gl_Position = projectionMatrix * view;
	vQ = corner;
	vColor = aColor;
	float fadeOut = aLook.x > 1.5 && aLook.x < 2.5 ? 0.8 : 0.25;
	vColor.a *= smoothstep( 0.0, 0.06, life ) * ( 1.0 - smoothstep( fadeOut, 1.0, life ) );
	// No giant sprites in the lens.
	vColor.a *= smoothstep( 0.4, 1.4, - view.z );
	vLook = aLook.xyz;
	vRay = view.xyz * mat3( viewMatrix );
}
`;

const PARTICLE_FOG = /* glsl */ `
#define SK_UNSCALED
${GLOBALS_GLSL}
${FOG_FUNCTIONS_GLSL}
uniform vec3 uFog;
uniform vec2 uFogRange;
vec3 skParticleFog( vec3 color, vec3 ray ) {
	float dist = length( ray );
	float t = max( dist - uFogRange.x, 0.0 ) / max( uFogRange.y - uFogRange.x, 1.0 );
	return mix( color, skFogColor( uFog, ray / max( dist, 1e-3 ) ), 1.0 - exp( - t * ( 0.6 + 2.6 * t ) ) );
}
`;

const BURST_FRAGMENT = /* glsl */ `
#include <common>
varying vec2 vQ;
varying vec4 vColor;
varying vec3 vLook;
varying vec3 vRay;
uniform vec3 uLight;
${SHAPES_GLSL}
${PARTICLE_FOG}
void main() {
	float a = vColor.a * skSprite( vLook.x, vQ, vLook.z );
	if ( a < 0.004 ) discard;
	float glow = vLook.y;
	float shade = vLook.x > 1.5 && vLook.x < 2.5 ? 0.6 + 0.5 * step( 0.0, vQ.x + vQ.y * 0.4 ) : 0.85 + 0.15 * vQ.y;
	vec3 color = vColor.rgb * mix( uLight * shade, vec3( 2.6 ), glow );
	color = mix( skParticleFog( color, vRay ), color, glow );
	// Premultiplied: glow removes the background darkening, which makes it additive.
	gl_FragColor = vec4( color * a * uSk[6].w, a * ( 1.0 - glow ) );
}
`;

const WEATHER_VERTEX = /* glsl */ `
attribute vec4 aSeed;
${GLOBALS_GLSL}
uniform vec3 uFlakeShift;
uniform vec3 uMoteShift;
uniform vec3 uMistShift;
uniform vec3 uFlakeVelocity;
// snowfall, blizzard, motes, mist
uniform vec4 uWeather;
varying vec2 vQ;
varying vec4 vData; // shape, alpha, seed, warmth
varying vec3 vRay;
vec3 wrapBox( vec3 p, vec3 box ) { return ( fract( ( p - cameraPosition ) / box + 0.5 ) - 0.5 ) * box; }
void main() {
	float kind = aSeed.w;
	vec3 local;
	vec2 offset;
	float alpha;
	float shape;
	vec2 corner = position.xy;
	mat3 toView = mat3( viewMatrix );
	if ( kind < 0.05 ) {
		// Wisps of mist, close to the ground and large.
		float k = kind / 0.05;
		vec3 box = vec3( 70.0, 9.0, 70.0 );
		local = wrapBox( aSeed.xyz * box + uMistShift, box );
		local.y -= 3.0;
		float size = 5.0 + 7.0 * k;
		offset = corner * vec2( size * 1.7, size * 0.55 );
		float d = length( local );
		alpha = clamp( uWeather.w * 1.3 + uWeather.y * 0.8 - k * 0.6, 0.0, 1.0 ) * 0.17 * smoothstep( 5.0, 14.0, d ) * ( 1.0 - smoothstep( 24.0, 34.0, d ) );
		shape = 0.0;
	} else {
		float k = ( kind - 0.05 ) / 0.95;
		float flakes = clamp( uWeather.x * 0.55 + uWeather.y * 0.6, 0.0, 1.0 );
		if ( k < flakes ) {
			vec3 box = mix( vec3( 26.0, 15.0, 26.0 ), vec3( 20.0, 11.0, 20.0 ), uWeather.y );
			vec3 sway = vec3( sin( skTime * ( 0.8 + aSeed.x ) + aSeed.y * 40.0 ), 0.0, cos( skTime * ( 0.7 + aSeed.y ) + aSeed.x * 40.0 ) ) * 0.35 * ( 1.0 - uWeather.y );
			local = wrapBox( aSeed.xyz * box + uFlakeShift * ( 0.8 + 0.4 * floor( aSeed.z * 3.0 ) * 0.5 ) + sway, box );
			vec2 along = ( toView * uFlakeVelocity ).xy;
			float speed = length( along );
			vec2 dir = speed > 0.01 ? along / speed : vec2( 0.0, 1.0 );
			float size = mix( 0.022, 0.046, aSeed.z );
			// Fast flakes turn into streaks.
			float streak = 1.0 + max( speed - 2.5, 0.0 ) * 1.5;
			offset = dir * corner.y * size * streak + vec2( dir.y, - dir.x ) * corner.x * size;
			alpha = 0.85 / ( 1.0 + ( streak - 1.0 ) * 0.05 ) * ( 1.0 - smoothstep( 7.0, 10.0, length( local.xz ) ) );
			shape = streak > 1.5 ? 1.0 : 3.0;
		} else {
			// Dust and pollen drifting in the sun.
			vec3 box = vec3( 16.0, 7.0, 16.0 );
			vec3 sway = vec3( sin( skTime * 0.5 + aSeed.x * 50.0 ), sin( skTime * 0.37 + aSeed.y * 50.0 ) * 0.6, cos( skTime * 0.43 + aSeed.z * 50.0 ) ) * 0.5;
			local = wrapBox( aSeed.xyz * box + uMoteShift + sway, box );
			offset = corner * mix( 0.006, 0.014, aSeed.z );
			alpha = step( k, 0.45 ) * uWeather.z * 0.75 * ( 1.0 - smoothstep( 5.5, 7.8, length( local.xz ) ) );
			shape = 4.0;
		}
	}
	vec4 view = vec4( toView * local, 1.0 );
	alpha *= smoothstep( 0.5, 1.6, - view.z );
	view.xy += offset;
	gl_Position = alpha > 0.003 ? projectionMatrix * view : vec4( 0.0, 0.0, -2.0, 1.0 );
	vQ = corner;
	vData = vec4( shape, alpha, aSeed.x, aSeed.y );
	vRay = local;
}
`;

const WEATHER_FRAGMENT = /* glsl */ `
#include <common>
varying vec2 vQ;
varying vec4 vData;
varying vec3 vRay;
uniform vec3 uLight;
uniform vec3 uSun;
${SHAPES_GLSL}
${PARTICLE_FOG}
void main() {
	float mote = step( 3.5, vData.x );
	float a = vData.y * skSprite( min( vData.x, 3.0 ), vQ, vData.z );
	if ( a < 0.003 ) discard;
	float toSun = pow( max( dot( normalize( vRay ), uSk[2].xyz ), 0.0 ), 5.0 );
	vec3 color = vec3( 0.93, 0.96, 1.0 ) * uLight;
	if ( vData.x < 0.5 ) color = skFogColor( uFog, normalize( vRay ) ) * 1.12;
	// Motes only shine where they catch the light.
	color = mix( color, uSun * ( 0.12 + toSun * 0.55 ) + uLight * 0.25, mote );
	gl_FragColor = vec4( color * a * uSk[6].w, a * ( 1.0 - mote * 0.7 ) );
}
`;

export class ParticleSystem {
  readonly objects: THREE.Mesh[] = [];
  private readonly burstMesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly weatherMesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly attributes: THREE.InstancedBufferAttribute[] = [];
  private readonly rng = new Rng(90210);
  private capacity: number;
  private cursor = 0;
  private time = 0;
  private lastDeath = -1;
  private readonly colorA = new THREE.Color();
  private readonly colorB = new THREE.Color();
  private readonly dirtyFrom: number[] = [];
  private readonly dirtyTo: number[] = [];

  constructor(
    detail: THREE.IUniform<THREE.DataArrayTexture>,
    private readonly maxBursts: number,
    private readonly maxWeather: number,
  ) {
    this.capacity = maxBursts;
    const burstGeometry = quad();
    for (const name of ['aStart', 'aVelocity', 'aColor', 'aMotion', 'aLook']) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(maxBursts * 4), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      burstGeometry.setAttribute(name, attribute);
      this.attributes.push(attribute);
    }
    // Birth time in the far past: dead.
    for (let i = 0; i < maxBursts; i++) this.attributes[0].array[i * 4 + 3] = -1e6;
    burstGeometry.instanceCount = 0;

    const shared = {
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    } as const;
    const uniforms = () => ({
      uSk: { value: globals },
      tDetail: detail,
      uFog: { value: new THREE.Color() },
      uFogRange: { value: new THREE.Vector2(60, 420) },
      uLight: { value: new THREE.Color(1, 1, 1) },
    });
    this.burstMesh = new THREE.Mesh(
      burstGeometry,
      new THREE.ShaderMaterial({
        ...shared,
        name: 'render.bursts',
        uniforms: { ...uniforms(), uTime: { value: 0 } },
        vertexShader: BURST_VERTEX,
        fragmentShader: BURST_FRAGMENT,
      }),
    );

    const weatherGeometry = quad();
    const seeds = new Float32Array(maxWeather * 4);
    for (let i = 0; i < maxWeather; i++) {
      seeds[i * 4] = this.rng.next();
      seeds[i * 4 + 1] = this.rng.next();
      seeds[i * 4 + 2] = this.rng.next();
      // Stratified, so any prefix of the buffer holds the same mix of kinds.
      seeds[i * 4 + 3] = (i * 0.61803398875) % 1;
    }
    weatherGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    this.weatherMesh = new THREE.Mesh(
      weatherGeometry,
      new THREE.ShaderMaterial({
        ...shared,
        name: 'render.weather',
        uniforms: {
          ...uniforms(),
          uSun: { value: new THREE.Color() },
          uFlakeShift: { value: new THREE.Vector3() },
          uMoteShift: { value: new THREE.Vector3() },
          uMistShift: { value: new THREE.Vector3() },
          uFlakeVelocity: { value: new THREE.Vector3() },
          uWeather: { value: new THREE.Vector4() },
        },
        vertexShader: WEATHER_VERTEX,
        fragmentShader: WEATHER_FRAGMENT,
      }),
    );
    this.burstMesh.name = 'particles.bursts';
    this.weatherMesh.name = 'particles.weather';
    this.burstMesh.renderOrder = 20;
    this.weatherMesh.renderOrder = 21;
    this.burstMesh.frustumCulled = false;
    this.weatherMesh.frustumCulled = false;
    this.objects.push(this.burstMesh, this.weatherMesh);
  }

  setCapacity(bursts: number, weather: number): void {
    this.capacity = Math.min(bursts, this.maxBursts);
    if (this.cursor >= this.capacity) this.cursor = 0;
    this.burstMesh.geometry.instanceCount = Math.min(this.burstMesh.geometry.instanceCount, this.capacity);
    this.weatherMesh.geometry.instanceCount = Math.min(weather, this.maxWeather);
  }

  spawn(kind: ParticleKind, position: THREE.Vector3, opts?: { count?: number; scale?: number; direction?: THREE.Vector3 }): void {
    const spec = BURSTS[kind];
    const scale = opts?.scale ?? 1;
    // A burst never takes more than a quarter of the pool.
    const count = Math.min(Math.max(1, Math.round(opts?.count ?? spec.count)), this.capacity >> 2);
    const direction = opts?.direction;
    const rng = this.rng;
    const [start, velocity, color, motion, look] = this.attributes;
    const a = this.colorA.set(spec.colors[0]);
    const b = this.colorB.set(spec.colors[1]);
    for (let n = 0; n < count; n++) {
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const o = slot * 4;
      const angle = rng.next() * Math.PI * 2;
      const z = rng.range(-1, 1);
      const flat = Math.sqrt(1 - z * z);
      let dx = Math.cos(angle) * flat;
      let dy = Math.abs(z) * 0.7 + spec.up * 0.5;
      let dz = Math.sin(angle) * flat;
      const radius = spec.radius * scale * Math.sqrt(rng.next());
      start.array[o] = position.x + dx * radius;
      start.array[o + 1] = position.y + Math.abs(z) * radius * 0.5;
      start.array[o + 2] = position.z + dz * radius;
      start.array[o + 3] = this.time - rng.next() * 0.03;
      if (direction) {
        dx = direction.x * 1.1 + dx * spec.spread * 0.6;
        dy = direction.y * 1.1 + dy * spec.spread * 0.6;
        dz = direction.z * 1.1 + dz * spec.spread * 0.6;
      }
      const speed = rng.range(spec.speed[0], spec.speed[1]) * (0.6 + 0.4 * scale);
      const life = rng.range(spec.life[0], spec.life[1]);
      velocity.array[o] = dx * speed;
      velocity.array[o + 1] = dy * speed;
      velocity.array[o + 2] = dz * speed;
      velocity.array[o + 3] = life;
      const t = rng.next();
      color.array[o] = a.r + (b.r - a.r) * t;
      color.array[o + 1] = a.g + (b.g - a.g) * t;
      color.array[o + 2] = a.b + (b.b - a.b) * t;
      color.array[o + 3] = spec.alpha;
      const size = scale * rng.range(0.7, 1.3);
      motion.array[o] = spec.size[0] * size;
      motion.array[o + 1] = spec.size[1] * size;
      motion.array[o + 2] = spec.gravity;
      motion.array[o + 3] = spec.drag;
      look.array[o] = spec.shape;
      look.array[o + 1] = spec.glow;
      look.array[o + 2] = rng.next();
      this.lastDeath = Math.max(this.lastDeath, this.time + life);
      this.markDirty(slot);
      if (slot >= this.burstMesh.geometry.instanceCount) this.burstMesh.geometry.instanceCount = slot + 1;
    }
  }

  private markDirty(slot: number): void {
    const last = this.dirtyTo.length - 1;
    if (last >= 0 && this.dirtyTo[last] === slot - 1) this.dirtyTo[last] = slot;
    else {
      this.dirtyFrom.push(slot);
      this.dirtyTo.push(slot);
    }
  }

  update(env: EnvironmentModel, dt: number, visible: boolean): void {
    this.time += dt;
    if (this.dirtyFrom.length) {
      for (const attribute of this.attributes) {
        attribute.clearUpdateRanges();
        for (let i = 0; i < this.dirtyFrom.length; i++) {
          attribute.addUpdateRange(this.dirtyFrom[i] * 4, (this.dirtyTo[i] - this.dirtyFrom[i] + 1) * 4);
        }
        attribute.needsUpdate = true;
      }
      this.dirtyFrom.length = 0;
      this.dirtyTo.length = 0;
    }
    // All dead: rewind so the draw shrinks to nothing.
    if (this.time > this.lastDeath && this.burstMesh.geometry.instanceCount > 0) {
      this.burstMesh.geometry.instanceCount = 0;
      this.cursor = 0;
    }
    this.burstMesh.visible = visible && this.burstMesh.geometry.instanceCount > 0;
    const weather = this.weatherMesh.material.uniforms;
    this.weatherMesh.visible = visible && env.snowfall + env.blizzard + env.motes + env.mist > 0.01;

    const amount = weather.uWeather.value as THREE.Vector4;
    amount.set(env.snowfall, env.blizzard, env.motes * env.day * (1 - env.night), env.mist);
    const velocity = weather.uFlakeVelocity.value as THREE.Vector3;
    const wind = 0.45 + env.blizzard * 0.75;
    velocity.set(env.windX * wind, -1.1 - env.blizzard * 1.2, env.windZ * wind);
    const strength = Math.hypot(velocity.x, velocity.z);
    // Spindrift streaks even when the world reports little wind.
    const floor = env.blizzard * 9;
    if (strength < floor) {
      const scale = strength > 0.05 ? floor / strength : 0;
      if (scale > 0) {
        velocity.x *= scale;
        velocity.z *= scale;
      } else velocity.x = floor;
    }
    (weather.uFlakeShift.value as THREE.Vector3).addScaledVector(velocity, dt);
    const drift = weather.uMoteShift.value as THREE.Vector3;
    drift.x += env.windX * 0.06 * dt;
    drift.z += env.windZ * 0.06 * dt;
    drift.y += 0.04 * dt;
    const mist = weather.uMistShift.value as THREE.Vector3;
    mist.x += (env.windX * 0.35 + 0.2) * dt;
    mist.z += env.windZ * 0.35 * dt;

    this.burstMesh.material.uniforms.uTime.value = this.time;
    const key = env.keyIntensity * 0.16;
    for (const mesh of this.objects) {
      const u = (mesh.material as THREE.ShaderMaterial).uniforms;
      (u.uFog.value as THREE.Color).setRGB(env.fogColor[0], env.fogColor[1], env.fogColor[2]);
      (u.uFogRange.value as THREE.Vector2).set(env.fogNear, env.fogFar);
      (u.uLight.value as THREE.Color).setRGB(
        env.skyTint[0] * 0.9 + env.keyColor[0] * key + 0.05,
        env.skyTint[1] * 0.9 + env.keyColor[1] * key + 0.05,
        env.skyTint[2] * 0.9 + env.keyColor[2] * key + 0.05,
      );
    }
    (weather.uSun.value as THREE.Color).setRGB(
      env.keyColor[0] * env.keyIntensity,
      env.keyColor[1] * env.keyIntensity,
      env.keyColor[2] * env.keyIntensity,
    );
  }

  dispose(): void {
    for (const mesh of this.objects) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

function quad(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(QUAD, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}
