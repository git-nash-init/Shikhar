/**
 * State every lit shader reads, and the small patches to three's shader chunks
 * that let plain materials from other modules take part (fog with height and
 * sun glow, selectable shadow filter).
 *
 * `globals` is one Float32Array behind the uniform `uSk[14]`. Built-in materials
 * clone their uniform objects but keep plain typed arrays by reference, so
 * writing the array once per frame updates every material in the scene.
 */
import * as THREE from 'three';
import { FOG_FUNCTIONS_GLSL, GLOBALS_GLSL } from './glsl';
import { liteChunks } from './liteShaders';

export { FOG_FUNCTIONS_GLSL, GLOBALS_GLSL };

export const globals = new Float32Array(14 * 4);

/** Offsets into `globals`. */
export const G = {
  /** normal maps, roughness maps, ambient occlusion, subsurface: 0 or 1 each */
  fx: 0,
  /** procedural variation 0/1, sparkle, time in seconds, unused */
  fx2: 4,
  /** key light direction (world), strength of the glow in the fog */
  sun: 8,
  /** glow colour, height-fog density */
  glow: 12,
  /** height-fog base y, falloff, reflection strength, wind strength */
  fog: 16,
  /** wind direction x z, gust phase, snowy ground 0..1 */
  wind: 20,
  /** sky fill colour, light scale (below 1 only without float render targets) */
  sky: 24,
  /** key light colour times intensity, night 0..1 */
  key: 28,
  /** campfire position in view space, brightness; only where the world has no light for it (low tier) */
  fire: 32,
  /** nearest lamp or flare in view space, 1 / range squared; low tier */
  lamp: 36,
  /** light of the surroundings as average, upward part and part towards the sun; low tier */
  around: 40,
  up: 44,
  towards: 48,
  /** colour times brightness of the lamp */
  lampColor: 52,
} as const;

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogRay;
#endif
`;
const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif
`;
const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogRay;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	${GLOBALS_GLSL}
	${FOG_FUNCTIONS_GLSL}
#endif
`;
const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogT = max( vFogDepth - fogNear, 0.0 ) / max( fogFar - fogNear, 1.0 );
		float fogFactor = 1.0 - exp( - fogT * ( 0.6 + 2.6 * fogT ) );
	#endif
	{
		float fogDist = length( vFogRay );
		vec3 fogRay = vFogRay / max( fogDist, 1e-3 );
		// Density falls off exponentially with height; integrated along the view ray.
		float fogRise = vFogRay.y * uSk[4].y;
		float fogColumn = abs( fogRise ) > 1e-3 ? ( 1.0 - exp( - clamp( fogRise, -8.0, 30.0 ) ) ) / fogRise : 1.0;
		float fogStart = exp( - clamp( ( cameraPosition.y - uSk[4].x ) * uSk[4].y, -3.0, 20.0 ) );
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * exp( - uSk[3].w * fogStart * fogColumn * fogDist * fogDist / ( fogDist + 14.0 ) );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, skFogColor( fogColor, fogRay ), clamp( fogFactor, 0.0, 1.0 ) );
	}
#endif
`;

/** Percentage-closer filters with fixed kernels (no per-pixel noise, so nothing shimmers). */
const SHADOW_FILTER = /* glsl */ `
				vec2 skSize = shadowMapSize;
				if ( shadowRadius < 0.5 ) {
					shadow = texture( shadowMap, vec3( shadowCoord.xy, shadowCoord.z ) );
				} else {
					vec2 skUv = shadowCoord.xy * skSize;
					vec2 skBase = floor( skUv + 0.5 );
					vec2 skF = skUv + 0.5 - skBase;
					skBase = ( skBase - 0.5 ) / skSize;
					vec2 skTexel = 1.0 / skSize;
					if ( shadowRadius < 2.5 ) {
						vec2 w0 = 3.0 - 2.0 * skF;
						vec2 w1 = 1.0 + 2.0 * skF;
						vec2 o0 = ( ( 2.0 - skF ) / w0 - 1.0 ) * skTexel;
						vec2 o1 = ( skF / w1 + 1.0 ) * skTexel;
						shadow = ( w0.x * w0.y * texture( shadowMap, vec3( skBase + o0, shadowCoord.z ) )
							+ w1.x * w0.y * texture( shadowMap, vec3( skBase + vec2( o1.x, o0.y ), shadowCoord.z ) )
							+ w0.x * w1.y * texture( shadowMap, vec3( skBase + vec2( o0.x, o1.y ), shadowCoord.z ) )
							+ w1.x * w1.y * texture( shadowMap, vec3( skBase + o1, shadowCoord.z ) ) ) / 16.0;
					} else {
						vec2 w0 = 4.0 - 3.0 * skF;
						vec2 w2 = 1.0 + 3.0 * skF;
						vec2 o0 = ( ( 3.0 - 2.0 * skF ) / w0 - 2.0 ) * skTexel;
						vec2 o1 = ( ( 3.0 + skF ) / 7.0 ) * skTexel;
						vec2 o2 = ( skF / w2 + 2.0 ) * skTexel;
						shadow = ( w0.x * w0.y * texture( shadowMap, vec3( skBase + o0, shadowCoord.z ) )
							+ 7.0 * w0.y * texture( shadowMap, vec3( skBase + vec2( o1.x, o0.y ), shadowCoord.z ) )
							+ w2.x * w0.y * texture( shadowMap, vec3( skBase + vec2( o2.x, o0.y ), shadowCoord.z ) )
							+ w0.x * 7.0 * texture( shadowMap, vec3( skBase + vec2( o0.x, o1.y ), shadowCoord.z ) )
							+ 49.0 * texture( shadowMap, vec3( skBase + o1, shadowCoord.z ) )
							+ w2.x * 7.0 * texture( shadowMap, vec3( skBase + vec2( o2.x, o1.y ), shadowCoord.z ) )
							+ w0.x * w2.y * texture( shadowMap, vec3( skBase + vec2( o0.x, o2.y ), shadowCoord.z ) )
							+ 7.0 * w2.y * texture( shadowMap, vec3( skBase + vec2( o1.x, o2.y ), shadowCoord.z ) )
							+ w2.x * w2.y * texture( shadowMap, vec3( skBase + o2, shadowCoord.z ) ) ) / 144.0;
					}
				}
`;

const PCF_START = 'vec2 texelSize = vec2( 1.0 ) / shadowMapSize;';
const PCF_END = ') * 0.2;';

/** Replaces three's noisy 5-tap disk filter. Returns the input unchanged if its shape is unknown. */
export function patchShadowChunk(source: string, filter = SHADOW_FILTER): string {
  const start = source.indexOf(PCF_START);
  const end = source.indexOf(PCF_END, start);
  if (start < 0 || end < 0) return source;
  return source.slice(0, start) + filter + source.slice(end + PCF_END.length);
}

/** One lookup; the hardware filters 2 x 2 texels in it. */
const SHADOW_SINGLE = '\t\t\t\tshadow = texture( shadowMap, shadowCoord.xyz );\n';

/**
 * Sunlit ground throws light back up. The sky photographs know nothing of the meadow or
 * snow below, and without this every shaded side goes black. Snow throws back most.
 */
const GROUND_BOUNCE = /* glsl */ `
#if defined( STANDARD ) && defined( USE_FOG )
	{
		float skBelow = 0.5 - 0.5 * dot( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, geometryNormal );
		vec3 skGroundTone = mix( vec3( 0.3, 0.27, 0.19 ), vec3( 0.42, 0.46, 0.52 ), uSk[5].w );
		reflectedLight.indirectDiffuse += material.diffuseContribution * RECIPROCAL_PI * uSk[7].rgb * skGroundTone * ( max( uSk[2].y, 0.0 ) * skBelow );
	}
#endif
`;

/**
 * Figures at night: a thin cold rim from the moon and sky, so a dark animal reads as a
 * shape and not as a hole. Only for plain materials (characters, creatures, props).
 */
const NIGHT_RIM = /* glsl */ `
#if defined( STANDARD ) && defined( USE_FOG ) && ! defined( SK_SURFACE )
	{
		float skNight = uSk[7].w;
		if ( skNight > 0.01 ) {
			float skEdge = 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
			float skUp = clamp( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).y * geometryNormal.y * 0.5 + 0.6, 0.0, 1.0 );
			reflectedLight.indirectSpecular += skNight * uSk[6].w * skUp
				* ( pow( skEdge, 3.5 ) * vec3( 0.12, 0.185, 0.3 ) + vec3( 0.008, 0.013, 0.021 ) );
		}
	}
#endif
`;

let patched = false;
let liteOn = false;
let full: Record<string, string> = {};
let lite: Record<string, string> | null = null;

/** True while the low tier's lighting is in place. */
export function isLite(): boolean {
  return liteOn;
}

/**
 * Swaps the lighting of every lit material between the full model and the low tier's.
 * Only shaders built afterwards see it: the caller rebuilds what exists. Returns true
 * when something changed.
 */
export function setLiteShaders(on: boolean): boolean {
  if (!lite || on === liteOn) return false;
  liteOn = on;
  Object.assign(THREE.ShaderChunk, on ? lite : full);
  return true;
}

export function installShaderPatches(): void {
  if (patched) return;
  patched = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const plainShadow = chunks.shadowmap_pars_fragment;
  lite = liteChunks(patchShadowChunk(plainShadow, SHADOW_SINGLE));
  if (!lite) console.warn('[render] the low tier keeps the full lighting: this version of three has other shader chunks');
  chunks.fog_pars_vertex = FOG_PARS_VERTEX;
  chunks.fog_vertex = FOG_VERTEX;
  chunks.fog_pars_fragment = FOG_PARS_FRAGMENT;
  chunks.fog_fragment = FOG_FRAGMENT;
  const shadow = patchShadowChunk(plainShadow);
  if (shadow === plainShadow) console.warn('[render] shadow filter patch did not apply; using the default filter');
  chunks.shadowmap_pars_fragment = shadow;
  chunks.lights_fragment_end += GROUND_BOUNCE + NIGHT_RIM;
  full = Object.fromEntries(Object.keys(lite ?? {}).map((name) => [name, chunks[name]]));
  const uniform = { value: globals };
  (THREE.UniformsLib.fog as Record<string, unknown>).uSk = uniform;
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader.uniforms && 'fogColor' in shader.uniforms) shader.uniforms.uSk = uniform;
  }
}
