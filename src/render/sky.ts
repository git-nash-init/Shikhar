/**
 * The visible sky (scattering, sun, clouds, moon, stars) and
 * the prefiltered environment cube baked from it.
 */
import * as THREE from 'three';
import { SKY_HEIGHT, SKY_WIDTH } from './atmosphere';
import { detailIndex } from './detailTextures';
import type { EnvironmentModel } from './environment';
import type { SkyPhotos } from './skyPhotos';
import type { TierConfig } from './tiers';
import { FOG_FUNCTIONS_GLSL, GLOBALS_GLSL, globals } from './shared';

const SKY_VERTEX = /* glsl */ `
varying vec3 vRay;
void main() {
	vRay = position;
	// Rotation only: the sky is infinitely far away. Pinned to the far plane.
	vec4 clip = projectionMatrix * vec4( mat3( viewMatrix ) * position * uSkyScale, 1.0 );
	gl_Position = clip.xyww;
	#ifndef ENV_PASS
		gl_Position.z = clip.w * 0.999999;
	#endif
}
`;

const SKY_FRAGMENT = /* glsl */ `
#include <common>
#define SK_UNSCALED
${GLOBALS_GLSL}
${FOG_FUNCTIONS_GLSL}
varying vec3 vRay;
uniform sampler2D tSky;
uniform highp sampler2DArray tDetail;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunColor;
uniform vec3 uGlow;
uniform vec3 uFog;
uniform vec3 uFill;
uniform vec3 uGround;
// cloudiness, night, horizon haze, cloud drift
uniform vec4 uSkyA;
// overcast, range visibility, unused, unused
uniform vec4 uSkyB;
// Sky pictures: offset, elevation bend, brightness, present
uniform sampler2D tPhotoA;
uniform sampler2D tPhotoB;
uniform vec4 uPhotoA;
uniform vec4 uPhotoB;
uniform vec3 uTintA;
uniform vec3 uTintB;
uniform float uPhotoMix;

vec3 photo( sampler2D tPhoto, vec4 place, vec3 tint, vec3 d ) {
	float high = asin( clamp( d.y, 0.0, 1.0 ) ) * ( 2.0 * RECIPROCAL_PI );
	vec2 uv = vec2( atan( d.x, - d.z ) * ( 0.5 * RECIPROCAL_PI ) + place.x, pow( max( high, 1e-4 ), place.y ) );
	#ifdef ENV_PASS
		// The map being filled is far coarser than the picture: average a few spots.
		vec3 c = vec3( 0.0 );
		for ( int i = 0; i < 4; i ++ ) {
			vec3 e = textureLod( tPhoto, uv + ( vec2( float( i & 1 ), float( i >> 1 ) ) - 0.5 ) * vec2( 0.0022, 0.009 ), 0.0 ).rgb;
			e *= e;
			// The sun is the key light's job; here it would be counted twice.
			c += min( 2.0 * e / max( 1.0 - e, 0.004 ), vec3( 6.0 ) ) * 0.25;
		}
	#else
		vec3 e = textureLod( tPhoto, uv, 0.0 ).rgb;
		e *= e;
		vec3 c = 2.0 * e / max( 1.0 - e, 0.004 );
	#endif
	return c * tint * place.z;
}

float hash31( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }

vec3 scattering( vec3 d, out float mie ) {
	vec2 sunFlat = normalize( uSunDir.xz + vec2( 1e-5, 0.0 ) );
	vec2 flat_ = normalize( d.xz + vec2( 1e-5, 0.0 ) );
	float azimuth = acos( clamp( dot( sunFlat, flat_ ), -1.0, 1.0 ) ) * RECIPROCAL_PI;
	vec2 uv = vec2( azimuth, sqrt( clamp( d.y, 0.0, 1.0 ) ) );
	uv = ( uv * vec2( ${SKY_WIDTH - 1}.0, ${SKY_HEIGHT - 1}.0 ) + 0.5 ) / vec2( ${SKY_WIDTH}.0, ${SKY_HEIGHT}.0 );
	vec4 s = texture2D( tSky, uv );
	mie = s.a;
	return s.rgb;
}

// Profile and faces of the far range. Returns coverage.
float farRange( vec3 d, float scale, float base, float height, float offset, out vec3 shade ) {
	float u = atan( d.x, d.z ) * ( 0.5 * RECIPROCAL_PI ) * scale + offset;
	float a = textureLod( tDetail, vec3( u, 0.13 + offset, ${detailIndex('ridge')}.0 ), 0.0 ).a;
	float b = textureLod( tDetail, vec3( u * 6.0, 0.57, ${detailIndex('ridge')}.0 ), 0.0 ).a;
	float top = base + height * ( a * 0.88 + b * 0.13 );
	float cover = smoothstep( 0.0, 0.0022, top - d.y );
	if ( cover <= 0.0 ) { shade = vec3( 0.0 ); return 0.0; }
	float depth = clamp( ( top - d.y ) / height, 0.0, 1.0 );
	vec2 faceUv = vec2( u * 3.0, d.y / height * 0.55 + a * 0.35 );
	vec4 face = textureLod( tDetail, vec3( faceUv, ${detailIndex('ridge')}.0 ), 0.5 );
	vec2 slope = face.xy * 2.0 - 1.0;
	vec3 side = normalize( vec3( d.z, 0.0, - d.x ) );
	vec3 n = normalize( - vec3( d.x, 0.0, d.z ) * 0.75 + side * slope.x * 1.7 + vec3( 0.0, 0.75 + slope.y, 0.0 ) );
	float light = max( dot( n, uSk[2].xyz ), 0.0 );
	float snow = smoothstep( 0.35, 0.62, 1.0 - depth * 0.75 + ( face.b - 0.5 ) * 0.9 + slope.y * 0.3 );
	vec3 albedo = mix( vec3( 0.12, 0.12, 0.135 ), vec3( 0.82, 0.86, 0.93 ), snow );
	shade = albedo * ( uSunColor * light * RECIPROCAL_PI + uFill * ( 0.75 + 0.35 * n.y ) );
	// Air between here and there, thicker towards the foot.
	float air = clamp( uSkyB.y + depth * depth * 0.55, 0.0, 1.0 );
	shade = mix( shade, skFogColor( uFog, d ), air );
	return cover;
}

vec3 stars( vec3 d ) {
	vec3 cell = d * 170.0;
	float h = hash31( floor( cell ) );
	float star = step( 0.982, h ) * ( 1.0 - smoothstep( 0.0, 0.42, length( fract( cell ) - 0.5 ) ) );
	star *= 0.35 + 0.65 * fract( h * 917.0 );
	star *= 0.75 + 0.25 * sin( skTime * ( 2.0 + h * 5.0 ) + h * 90.0 );
	return vec3( 0.8, 0.9, 1.0 ) * star * smoothstep( 0.02, 0.3, d.y );
}

vec3 computedSky( vec3 d ) {
	float cloudiness = uSkyA.x;
	float night = uSkyA.y;
	float mie;
	vec3 color = scattering( d, mie );
	float cosSun = dot( d, uSunDir );
	float up = max( d.y, 0.0 );

	// Forward scattering towards the sun (Cornette-Shanks).
	float g = 0.76;
	float phase = 0.1193 * ( 1.0 - g * g ) * ( 1.0 + cosSun * cosSun ) / ( ( 2.0 + g * g ) * pow( max( 1.0 + g * g - 2.0 * g * cosSun, 1e-4 ), 1.5 ) );
	float halo = pow( max( cosSun, 0.0 ), 9.0 ) * 0.10 + pow( max( cosSun, 0.0 ), 70.0 ) * 0.22;
	float clearSun = 1.0 - uSkyB.x;
	color += uGlow * ( mie * phase * 1.6 + halo ) * mix( 0.35, 1.0, clearSun );

	#ifndef ENV_PASS
		// Disc with limb darkening.
		float disc = smoothstep( 0.99972, 0.99988, cosSun );
		color += uGlow * disc * 22.0 * clearSun * clearSun;

		if ( night > 0.01 ) {
			float dim = night * ( 1.0 - uSkyB.x );
			color += stars( d ) * dim * 1.5;
			// Milky band.
			float band = 1.0 - abs( dot( d, normalize( vec3( 0.55, 0.35, -0.5 ) ) ) ) * 2.6;
			float dust = texture( tDetail, vec3( d.xz * 0.6 + d.y * 0.4, ${detailIndex('cloud')}.0 ) ).b;
			color += vec3( 0.10, 0.12, 0.19 ) * max( band, 0.0 ) * dust * dim * 0.55;
		}
	#endif
	float cosMoon = dot( d, uMoonDir );
	if ( night > 0.01 ) {
		float moon = smoothstep( 0.99945, 0.9996, cosMoon );
		color += vec3( 0.75, 0.85, 1.0 ) * night * ( moon * 2.6 + pow( max( cosMoon, 0.0 ), 60.0 ) * 0.10 );
	}

	// One soft cloud sheet; density towards the sun shades it.
	float deck = smoothstep( 0.015, 0.22, d.y );
	if ( deck > 0.0 && cloudiness > 0.01 ) {
		vec2 uv = d.xz / ( d.y + 0.16 ) * 0.17 + uSkyA.w * uSk[5].xy;
		float big = texture( tDetail, vec3( uv, ${detailIndex('cloud')}.0 ) ).a;
		float fine = texture( tDetail, vec3( uv * 3.1 + 0.4, ${detailIndex('cloud')}.0 ) ).b;
		float raw = big * 0.72 + fine * 0.34;
		float threshold = mix( 0.72, 0.16, cloudiness );
		float density = smoothstep( threshold, threshold + 0.34, raw );
		vec2 towards = uSk[2].xz / ( abs( uSk[2].y ) + 0.35 ) * 0.022;
		float ahead = texture( tDetail, vec3( uv + towards, ${detailIndex('cloud')}.0 ) ).a * 0.72 + fine * 0.34;
		float lit = exp( - max( smoothstep( threshold, threshold + 0.6, ahead ), 0.0 ) * 2.2 );
		float silver = pow( max( dot( d, uSk[2].xyz ), 0.0 ), 8.0 );
		vec3 cloud = uFill * ( 0.95 + 0.4 * ( 1.0 - density ) )
			+ uSunColor * lit * ( 0.13 + silver * 0.55 * ( 1.0 - density * 0.6 ) );
		cloud = mix( cloud, uFog * 0.96, uSkyB.x * 0.65 );
		color = mix( color, cloud, density * deck * 0.94 );
	}
	return color;
}

void main() {
	vec3 d = normalize( vRay );
	vec3 color;
	float shown = mix( uPhotoA.w, uPhotoB.w, uPhotoMix );
	if ( shown > 0.999 ) color = vec3( 0.0 );
	else color = computedSky( d );
	if ( shown > 0.0 ) {
		vec3 a = color;
		vec3 b = color;
		if ( uPhotoA.w > 0.5 && uPhotoMix < 1.0 ) a = photo( tPhotoA, uPhotoA, uTintA, d );
		if ( uPhotoB.w > 0.5 && uPhotoMix > 0.0 ) b = photo( tPhotoB, uPhotoB, uTintB, d );
		vec3 picture = mix( a, b, uPhotoMix );
		#ifndef ENV_PASS
			// The sun of the picture can sit behind a cloud or a few degrees off; its glow marks the real spot.
			float toSun = max( dot( d, uSunDir ), 0.0 );
			picture += uGlow * ( pow( toSun, 70.0 ) * 0.16 + pow( toSun, 900.0 ) * 0.9 ) * ( 1.0 - uSkyB.x ) * ( 1.0 - uSkyA.y ) * shown;
			if ( uSkyA.y > 0.01 ) {
				float moon = dot( d, uMoonDir );
				picture += stars( d ) * uSkyA.y * shown * ( 1.0 - uSkyB.x ) * 1.7;
				picture += vec3( 0.75, 0.85, 1.0 ) * uSkyA.y * shown * ( 1.0 - uSkyB.x )
					* ( smoothstep( 0.99945, 0.9996, moon ) * 2.2 + pow( max( moon, 0.0 ), 120.0 ) * 0.08 );
			}
		#endif
		color = picture;
	}

	vec3 haze = skFogColor( uFog, d );
	#ifdef ENV_PASS
	// Two snowy ranges for reflections; on screen the world draws real peaks.
	if ( d.y < 0.36 && uSkyB.y < 0.985 ) {
		vec3 shade;
		float cover = farRange( d, 2.0, 0.03, 0.25, 0.31, shade );
		color = mix( color, shade, cover );
		cover = farRange( d, 3.0, -0.01, 0.17, 0.77, shade );
		color = mix( color, shade, cover );
	}
	#endif
	color = mix( color, haze, clamp( exp( - max( d.y, 0.0 ) * uSkyA.z ) * mix( 0.62, 1.0, uSkyB.y ), 0.0, 1.0 ) );
	// Seen from inside a mist bank the sky only clears high up.
	// Mist lies in the valley: above it there is still a sky.
	color = mix( color, haze, uSkyB.z * 0.85 * ( 1.0 - smoothstep( 0.03, 0.42, d.y ) ) );
	#ifdef ENV_PASS
		// Light bounced from the ground.
		vec3 bounce = uGround * ( uSunColor * max( uSk[2].y, 0.0 ) * RECIPROCAL_PI + uFill );
		color = mix( color, bounce, 1.0 - smoothstep( -0.12, 0.02, d.y ) );
		color = min( color, vec3( 12.0 ) );
	#else
		color = mix( color, haze, 1.0 - smoothstep( -0.03, 0.0, d.y ) );
	#endif
	gl_FragColor = vec4( color * uSk[6].w, 1.0 );
}
`;

/** Number of roughness levels of the baked environment. */
const ENV_LEVELS = 5;

const FILTER_FRAGMENT = /* glsl */ `
#include <common>
varying vec3 vWorldDirection;
uniform samplerCube tSource;
uniform float uRoughness;
void main() {
	vec3 n = normalize( vWorldDirection );
	if ( uRoughness < 0.01 ) {
		gl_FragColor = vec4( textureLod( tSource, n, 0.0 ).rgb, 1.0 );
		return;
	}
	float alpha = uRoughness * uRoughness;
	float a2 = alpha * alpha;
	vec3 up = abs( n.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
	vec3 t = normalize( cross( up, n ) );
	vec3 b = cross( n, t );
	vec3 sum = vec3( 0.0 );
	float weight = 0.0;
	for ( int i = 0; i < TAPS; i ++ ) {
		// Golden-angle spiral through the GGX distribution of visible normals (view = normal).
		float x = ( float( i ) + 0.5 ) / float( TAPS );
		float phi = float( i ) * 2.39996323;
		float q = 1.0 / ( 1.0 - x + a2 * x );
		float ndl = ( 1.0 - x - a2 * x ) * q;
		if ( ndl > 0.0 ) {
			float s = 2.0 * alpha * sqrt( x * ( 1.0 - x ) ) * q;
			vec3 l = n * ndl + ( t * cos( phi ) + b * sin( phi ) ) * s;
			// Read the source level whose texels match the area this sample stands for.
			float lod = log2( ENV_SIZE ) + 0.5 * log2( 6.0 / ( float( TAPS ) * a2 ) ) + log2( a2 * q ) + 0.5;
			sum += textureLod( tSource, l, max( lod, 0.0 ) ).rgb * ndl;
			weight += ndl;
		}
	}
	gl_FragColor = vec4( sum / max( weight, 1e-4 ), 1.0 );
}
`;

export class SkySystem {
  readonly mesh: THREE.Mesh;
  private readonly texture: THREE.DataTexture;
  private readonly half: Uint16Array;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly envUniforms: Record<string, THREE.IUniform>;
  private readonly material: THREE.ShaderMaterial;
  private readonly envMaterial: THREE.ShaderMaterial;
  private readonly filterMaterial: THREE.ShaderMaterial;
  private readonly box: THREE.Mesh;
  private readonly cubeCamera: THREE.CubeCamera;
  private source: THREE.WebGLCubeRenderTarget | null = null;
  private target: THREE.WebGLCubeRenderTarget | null = null;
  private skyVersion = -1;
  private drift = 0;

  private bakeStep = -1;
  private readonly baked = [1e9, 0, 0, 0, 0, 0, 0];
  private readonly current = [0, 0, 0, 0, 0, 0, 0];
  private sinceBake = 0;
  bakes = 0;
  /** Falloff of the haze with height and how much of the range it hides; the low tier's light needs them. */
  hazeFalloff = 10;
  veil = 0.3;
  private env = { size: 128, taps: 40, every: 0.7 };

  constructor(
    detail: THREE.IUniform<THREE.DataArrayTexture>,
    private readonly type: THREE.TextureDataType,
    photos: SkyPhotos,
  ) {
    this.half = new Uint16Array(SKY_WIDTH * SKY_HEIGHT * 4);
    this.texture = new THREE.DataTexture(this.half, SKY_WIDTH, SKY_HEIGHT, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.name = 'render.sky';
    this.uniforms = {
      uSk: { value: globals },
      uSkyScale: { value: 1 },
      tSky: { value: this.texture },
      tDetail: detail,
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color() },
      uFog: { value: new THREE.Color() },
      uFill: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uSkyA: { value: new THREE.Vector4() },
      uSkyB: { value: new THREE.Vector4(0, 0, 0, 1) },
      tPhotoA: photos.a.texture,
      tPhotoB: photos.b.texture,
      uPhotoA: photos.a.place,
      uPhotoB: photos.b.place,
      uTintA: photos.a.tint,
      uTintB: photos.b.tint,
      uPhotoMix: photos.mix,
    };
    this.envUniforms = { ...this.uniforms };
    const common = { depthWrite: false, side: THREE.BackSide, fog: false, toneMapped: false };
    const vertexShader = `uniform float uSkyScale;\n${SKY_VERTEX}`;
    this.material = new THREE.ShaderMaterial({ ...common, name: 'render.sky', uniforms: this.uniforms, vertexShader, fragmentShader: SKY_FRAGMENT });
    this.envMaterial = new THREE.ShaderMaterial({
      ...common,
      name: 'render.skyEnv',
      depthTest: false,
      defines: { ENV_PASS: 1 },
      uniforms: this.envUniforms,
      vertexShader,
      fragmentShader: SKY_FRAGMENT,
    });
    this.filterMaterial = new THREE.ShaderMaterial({
      ...common,
      name: 'render.envFilter',
      depthTest: false,
      defines: { TAPS: 40, ENV_SIZE: '128.0' },
      uniforms: { tSource: { value: null }, uRoughness: { value: 0 } },
      vertexShader: 'varying vec3 vWorldDirection;\nvoid main() { vWorldDirection = position; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: FILTER_FRAGMENT,
    });
    const geometry = new THREE.BoxGeometry(10, 10, 10);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    // After every opaque object: hidden sky pixels cost nothing.
    this.mesh.renderOrder = 10_000;
    this.box = new THREE.Mesh(geometry, this.envMaterial);
    this.box.frustumCulled = false;
    this.cubeCamera = new THREE.CubeCamera(0.5, 50, null as unknown as THREE.WebGLCubeRenderTarget);
  }

  configure(env: TierConfig['env']): void {
    if (env.size !== this.env.size) {
      this.source?.dispose();
      this.target?.dispose();
      this.source = this.target = null;
      this.invalidate();
    }
    this.env = env;
    Object.assign(this.filterMaterial.defines, { TAPS: env.taps, ENV_SIZE: `${env.size}.0` });
    this.filterMaterial.needsUpdate = true;
  }

  get environment(): THREE.Texture | null {
    return this.target?.texture ?? null;
  }

  /** Copies the current environment into the uniforms. Cheap; runs every frame. */
  update(env: EnvironmentModel, moon: THREE.Vector3, dt: number): void {
    if (this.skyVersion !== env.skyVersion) {
      this.skyVersion = env.skyVersion;
      for (let i = 0; i < this.half.length; i++) this.half[i] = THREE.DataUtils.toHalfFloat(env.sky[i]);
      this.texture.needsUpdate = true;
    }
    this.drift += dt * (0.0012 + Math.hypot(env.windX, env.windZ) * 0.00025);
    const u = this.uniforms;
    (u.uSunDir.value as THREE.Vector3).set(env.skySun.x, env.skySun.y, env.skySun.z);
    (u.uMoonDir.value as THREE.Vector3).copy(moon);
    const key = env.keyIntensity;
    (u.uSunColor.value as THREE.Color).setRGB(env.keyColor[0] * key, env.keyColor[1] * key, env.keyColor[2] * key);
    (u.uGlow.value as THREE.Color).setRGB(env.glowColor[0], env.glowColor[1], env.glowColor[2]);
    (u.uFog.value as THREE.Color).setRGB(env.fogColor[0], env.fogColor[1], env.fogColor[2]);
    (u.uFill.value as THREE.Color).setRGB(env.skyTint[0], env.skyTint[1], env.skyTint[2]);
    (u.uGround.value as THREE.Color).setRGB(env.ground[0], env.ground[1], env.ground[2]);
    const overcast = Math.max(0, (env.cloudiness - 0.4) / 0.6);
    // The range fades out as visibility drops below a few hundred metres.
    const veil = THREE.MathUtils.clamp(1.12 - env.visibility / 520, 0.22, THREE.MathUtils.lerp(1, 0.58, env.mist * (1 - env.blizzard)));
    this.veil = veil;
    this.hazeFalloff = THREE.MathUtils.lerp(26, 0.7, Math.sqrt(Math.max((veil - 0.22) / 0.78, overcast * 0.5)));
    (u.uSkyA.value as THREE.Vector4).set(env.cloudiness, env.night, this.hazeFalloff, this.drift);
    (u.uSkyB.value as THREE.Vector4).set(overcast, veil, Math.min(1, env.mist * 1.1), 0);
  }

  /** Marks the environment map stale (context restored, layer switched on). */
  invalidate(): void {
    this.baked[0] = 1e9;
    this.bakeStep = -1;
    this.texture.needsUpdate = true;
  }

  /**
   * Refreshes the environment map when the light has moved enough. The work is
   * spread over several frames, one roughness level each; the first bake runs
   * at once.
   */
  bake(renderer: THREE.WebGLRenderer, env: EnvironmentModel, dt: number, photos: SkyPhotos): void {
    this.sinceBake += dt;
    if (!this.source || !this.target) this.allocate();
    if (this.bakeStep < 0) {
      env.signature(this.current);
      // A new picture is a new light: count shown pictures and the fade between them.
      this.current[6] = photos.revision * 9 + photos.mix.value * 5;
      let change = 0;
      for (let i = 0; i < this.current.length; i++) change += Math.abs(this.current[i] - this.baked[i]);
      const first = this.baked[0] > 1e8;
      // Small drifts can wait their turn; a different sky (night after day, a new picture) cannot.
      if (!first && (change < 0.45 || this.sinceBake < Math.min(this.env.every, 1 / change))) return;
      for (let i = 0; i < this.current.length; i++) this.baked[i] = this.current[i];
      this.sinceBake = 0;
      this.bakes++;
      if (first || change > 6) {
        for (let step = 0; step <= ENV_LEVELS; step++) this.runStep(renderer, step);
        return;
      }
      this.bakeStep = 0;
    }
    this.runStep(renderer, this.bakeStep);
    this.bakeStep = this.bakeStep >= ENV_LEVELS ? -1 : this.bakeStep + 1;
  }

  private allocate(): void {
    const { size } = this.env;
    this.source = new THREE.WebGLCubeRenderTarget(size, {
      type: this.type,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    this.source.texture.name = 'render.envSource';
    this.target = new THREE.WebGLCubeRenderTarget(size, {
      type: this.type,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    const texture = this.target.texture as THREE.CubeTexture & { isPMREMTexture?: boolean; mipmaps: { width: number; height: number }[] };
    texture.name = 'render.env';
    // Same layout as three's own PMREM: level l holds roughness 1 - sqrt(1 - l / max).
    for (let level = 0; level < ENV_LEVELS; level++) texture.mipmaps.push({ width: size >> level, height: size >> level });
    texture.isPMREMTexture = true;
    this.filterMaterial.uniforms.tSource.value = this.source.texture;
  }

  private runStep(renderer: THREE.WebGLRenderer, step: number): void {
    const autoUpdate = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    const camera = this.cubeCamera;
    if (step === 0) {
      this.box.material = this.envMaterial;
      camera.renderTarget = this.source!;
      camera.activeMipmapLevel = 0;
      camera.update(renderer, this.box as unknown as THREE.Scene);
    } else {
      const level = step - 1;
      this.box.material = this.filterMaterial;
      this.filterMaterial.uniforms.uRoughness.value = 1 - Math.sqrt(1 - level / (ENV_LEVELS - 1));
      camera.renderTarget = this.target!;
      camera.activeMipmapLevel = level;
      const full = this.env.size;
      const size = full >> level;
      this.target!.viewport.set(0, 0, size, size);
      camera.update(renderer, this.box as unknown as THREE.Scene);
      this.target!.viewport.set(0, 0, full, full);
    }
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = autoUpdate;
  }

  dispose(): void {
    this.source?.dispose();
    this.target?.dispose();
    this.source = this.target = null;
    this.texture.dispose();
    this.material.dispose();
    this.envMaterial.dispose();
    this.filterMaterial.dispose();
    this.mesh.geometry.dispose();
  }
}

