/**
 * The shared material library. Everything extends MeshStandardMaterial through
 * onBeforeCompile, so three's lights, shadows, environment light and fog keep
 * working and plain materials from other modules match.
 *
 * Detail is projected from object space (terrain: world space) instead of UVs:
 * nothing stretches on cliffs, geometry needs no UVs, and the pattern stays
 * attached to things that move. Normals are bent with screen-space derivatives
 * of the projected height, which is correct under any instance transform.
 */
import * as THREE from 'three';
import type { MaterialLibrary } from '../core/types';
import { GLOBALS_GLSL, globals } from './shared';
import { detailIndex, type DetailLayer } from './detailTextures';

export interface MaterialSystem {
  library: MaterialLibrary;
  /** Extends a standard material with one of the surface programs. */
  extend(material: THREE.MeshStandardMaterial, surface: SurfaceProgram): THREE.MeshStandardMaterial;
  setCheap(cheap: boolean): void;
  dispose(): void;
}

export interface SurfaceProgram {
  key: string;
  defines?: Record<string, string | number>;
  uniforms?: Record<string, THREE.IUniform>;
  /** Added before main() in the vertex shader. */
  vertexPars?: string;
  /** Runs after `transformed` and `objectNormal` exist; may edit `transformed` and `skBend`. */
  vertexMain?: string;
  /** Added before main() in the fragment shader. */
  fragmentPars?: string;
  /** Edits diffuseColor, skRough, skGrad and skSnow. */
  surface: string;
  /** Runs after direct lights, with `directLight` still holding the key light. */
  lighting?: string;
  /** Runs after the environment lookup, before indirect light is applied. */
  indirect?: string;
  /** Runs last, on outgoingLight / diffuseColor.a. */
  final?: string;
}

const VERTEX_PARS = /* glsl */ `
${GLOBALS_GLSL}
#if ! defined( USE_COLOR ) && ! defined( USE_COLOR_ALPHA )
	attribute vec3 color;
#endif
attribute vec4 surface;
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vTint;
varying vec4 vSurface;
#ifdef SK_SWAY
	// Travelling gusts: a slow swell plus a fast flutter, both along the wind.
	vec3 skWind( vec3 p, float phase ) {
		float t = uSk[5].z;
		vec2 dir = uSk[5].xy;
		float along = dot( p.xz, dir );
		float gust = 0.55 + 0.45 * sin( along * 0.09 - t * 1.1 + phase );
		float flutter = sin( along * 1.3 - t * 5.2 + phase * 3.0 ) * 0.35 + sin( t * 8.7 + phase * 5.0 + p.y * 2.0 ) * 0.15;
		float push = uSk[4].w * gust;
		return vec3( dir.x, -0.12, dir.y ) * push + vec3( -dir.y, 0.4, dir.x ) * flutter * push;
	}
#endif
`;

const VERTEX_MAIN = /* glsl */ `
	vObjPos = transformed;
	vObjNormal = objectNormal;
	// Missing attributes read as (0,0,0,1): treat black as "no tint", and w = 1 as unoccluded.
	vTint = color.rgb;
	vSurface = surface;
`;

const FRAGMENT_PARS = /* glsl */ `
${GLOBALS_GLSL}
uniform highp sampler2DArray tDetail;
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vTint;
varying vec4 vSurface;

vec2 skSlope( vec4 t ) { return t.xy * 2.0 - 1.0; }

vec4 skTex( float layer, vec2 uv ) { return texture( tDetail, vec3( uv, layer ) ); }

// Projects a tile along the main axis (and the second one unless SK_CHEAP) of n.
// grad receives the slope as an object-space gradient.
vec4 skProject( float layer, vec3 p, vec3 n, out vec3 grad ) {
	vec3 a = abs( n );
	bool ax = a.x >= a.y && a.x >= a.z;
	bool ay = ! ax && a.y >= a.z;
	vec3 dx = dFdx( p );
	vec3 dy = dFdy( p );
	vec2 uv = ax ? p.zy : ( ay ? p.xz : p.xy );
	vec2 ux = ax ? dx.zy : ( ay ? dx.xz : dx.xy );
	vec2 uy = ax ? dy.zy : ( ay ? dy.xz : dy.xy );
	vec4 t = textureGrad( tDetail, vec3( uv, layer ), ux, uy );
	vec2 s = skSlope( t );
	grad = ax ? vec3( 0.0, s.y, s.x ) : ( ay ? vec3( s.x, 0.0, s.y ) : vec3( s.x, s.y, 0.0 ) );
	#ifndef SK_CHEAP
		// The runner-up axis.
		bool bx = ! ax && ( ay ? a.x >= a.z : a.x >= a.y );
		bool by = ! ay && ! bx && ( ax ? a.y >= a.z : true );
		float first = ax ? a.x : ( ay ? a.y : a.z );
		float second = bx ? a.x : ( by ? a.y : a.z );
		float w = clamp( ( second - 0.5 * first ) / max( first * 0.5, 1e-3 ), 0.0, 1.0 );
		w = w * w * 0.5;
		uv = bx ? p.zy : ( by ? p.xz : p.xy );
		ux = bx ? dx.zy : ( by ? dx.xz : dx.xy );
		uy = bx ? dy.zy : ( by ? dy.xz : dy.xy );
		vec4 t2 = textureGrad( tDetail, vec3( uv + 0.37, layer ), ux, uy );
		vec2 s2 = skSlope( t2 );
		vec3 g2 = bx ? vec3( 0.0, s2.y, s2.x ) : ( by ? vec3( s2.x, 0.0, s2.y ) : vec3( s2.x, s2.y, 0.0 ) );
		t = mix( t, t2, w );
		grad = mix( grad, g2, w );
	#endif
	return t;
}

// Bends the view-space normal by an object-space height gradient.
vec3 skBendNormal( vec3 viewPos, vec3 n, vec3 grad, vec3 objPos ) {
	vec3 sx = dFdx( viewPos );
	vec3 sy = dFdy( viewPos );
	vec2 dh = vec2( dot( grad, dFdx( objPos ) ), dot( grad, dFdy( objPos ) ) );
	vec3 r1 = cross( sy, n );
	vec3 r2 = cross( n, sx );
	float det = dot( sx, r1 );
	vec3 g = sign( det ) * ( dh.x * r1 + dh.y * r2 );
	return normalize( abs( det ) * n - g + n * 1e-9 );
}

float skHash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.y ); }
`;

/** Placed where three reads its roughness map: runs the surface program. */
const SURFACE_BLOCK = (surface: string) => /* glsl */ `
	float skRough = roughness;
	vec3 skGrad = vec3( 0.0 );
	float skSnow = 0.0;
	float skAo = mix( 1.0, vSurface.w, skAoAmt );
	bool skHasTint = dot( vTint, vec3( 1.0 ) ) > 0.0;
	vec3 skTint = skHasTint ? vTint : vec3( 1.0 );
	vec3 skN = normalize( vObjNormal );
	{
		${surface}
	}
	float roughnessFactor = clamp( mix( roughness, skRough, skRoughAmt ), 0.04, 1.0 );
`;

const NORMAL_BLOCK = /* glsl */ `
	normal = skBendNormal( - vViewPosition, normal, skGrad * skNormalAmt, vObjPos );
`;

const AO_BLOCK = /* glsl */ `
	reflectedLight.indirectDiffuse *= skAo;
	reflectedLight.indirectSpecular *= skAo * skAo;
	reflectedLight.directDiffuse *= mix( 1.0, skAo, 0.3 );
	#include <aomap_fragment>
`;

/** Unshadowed colour of the key light, for light that travels through thin things. */
const SSS_PARS = /* glsl */ `
vec3 skKeyColor() { return uSk[7].rgb; }
vec3 skKeyDir() { return normalize( ( viewMatrix * vec4( uSk[2].xyz, 0.0 ) ).xyz ); }
float skShade( vec3 litColor ) { return clamp( dot( litColor, vec3( 1.0 ) ) / max( dot( uSk[7].rgb, vec3( 1.0 ) ), 1e-4 ), 0.0, 1.0 ); }
// Shadow term of the last light three evaluated, which is the key light.
#if NUM_DIR_LIGHTS > 0 || NUM_SUN_LIGHTS > 0
	#define SK_KEY_SHADE skShade( directLight.color )
#else
	#define SK_KEY_SHADE 1.0
#endif
`;

const TRANSMISSION = (strength: string) => /* glsl */ `
	{
		vec3 L = skKeyDir();
		float shade = mix( 0.2, 1.0, SK_KEY_SHADE );
		float ndl = dot( geometryNormal, L );
		// Light wraps around thin blades and leaks through from behind.
		float wrap = max( ( ndl + 0.5 ) / 2.25, 0.0 ) - max( ndl, 0.0 ) * 0.4444;
		float behind = max( dot( geometryViewDir, - normalize( L + geometryNormal * 0.35 ) ), 0.0 );
		float through = pow( behind, 4.0 ) * 0.9 + max( - ndl, 0.0 ) * 0.45;
		vec3 leafLight = diffuseColor.rgb / max( max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ), 0.05 );
		vec3 through3 = mix( diffuseColor.rgb, leafLight * leafLight * 0.24, 0.55 );
		reflectedLight.directDiffuse += skSssAmt * shade * skKeyColor() * RECIPROCAL_PI
			* ( max( wrap, 0.0 ) * diffuseColor.rgb + through * through3 * ${strength} );
	}
`;

const SNOW_LIGHTING = /* glsl */ `
	if ( skSnow > 0.01 ) {
		vec3 L = skKeyDir();
		float shade = SK_KEY_SHADE;
		float ndl = dot( geometryNormal, L );
		// Sunlight diffuses sideways inside the pack and comes out bluish past the terminator.
		float wrap = max( ( ndl + 0.45 ) / 1.45, 0.0 );
		float lit = max( ndl, 0.0 ) * shade;
		vec3 scatter = skKeyColor() * RECIPROCAL_PI * vec3( 0.34, 0.58, 1.0 ) * max( wrap * ( 0.35 + 0.65 * shade ) - lit, 0.0 ) * 0.42;
		vec3 fill = uSk[6].rgb * vec3( 0.25, 0.5, 1.0 ) * ( 1.0 - lit ) * 0.32;
		reflectedLight.directDiffuse += skSssAmt * skSnow * ( scatter + fill ) * diffuseColor.rgb;
		#ifndef SK_CHEAP
			// Sparkle: single grains flash when their random facet meets the half vector.
			float near = 1.0 - smoothstep( 6.0, 22.0, vViewPosition.z );
			if ( near > 0.0 && skRoughAmt > 0.0 ) {
				vec2 cell = floor( vObjPos.xz * 70.0 );
				float h = skHash( cell );
				vec3 facet = normalize( vec3( skHash( cell + 17.0 ), skHash( cell + 31.0 ), skHash( cell + 47.0 ) ) * 2.0 - 1.0 + geometryNormal * 1.6 );
				float flash = pow( max( dot( facet, normalize( L + geometryViewDir ) ), 0.0 ), 90.0 );
				reflectedLight.directSpecular += skSnow * near * shade * step( 0.8, h ) * flash * skKeyColor() * 2.6;
			}
		#endif
	}
`;

/** Simple surface: one tile modulating a base colour. */
const PROP = (layer: DetailLayer, scale: string, albedo: string, rough: string) => /* glsl */ `
	diffuseColor.rgb *= skTint;
	vec4 t = skProject( ${detailIndex(layer)}.0, vObjPos * ${scale}, skN, skGrad );
	diffuseColor.rgb *= mix( vec3( 1.0 ), ${albedo}, skNoiseAmt );
	skRough = ${rough};
`;

export const TERRAIN: SurfaceProgram = {
  key: 'terrain',
  defines: { SK_TERRAIN: 1 },
  vertexMain: /* glsl */ `
	vec4 skWorld = modelMatrix * vec4( transformed, 1.0 );
  `,
  surface: /* glsl */ `
	vec3 p = vObjPos;
	float upness = skN.y;
	float snow = clamp( vSurface.x, 0.0, 1.0 );
	float rock = clamp( vSurface.y, 0.0, 1.0 );
	float wet = clamp( vSurface.z, 0.0, 1.0 );
	float cliff = 1.0 - smoothstep( 0.52, 0.74, upness );
	rock = max( rock, cliff * ( 1.0 - snow * 0.6 ) );

	vec4 broad = skTex( ${detailIndex('ground')}.0, p.xz * 0.021 );
	vec4 soil = skTex( ${detailIndex('ground')}.0, p.xz * 0.42 );
	#ifndef SK_CHEAP
		// A second, turned copy at another size hides the repeat.
		vec4 soil2 = skTex( ${detailIndex('ground')}.0, vec2( p.x * 0.8 + p.z * 0.6, p.z * 0.8 - p.x * 0.6 ) * 0.27 );
		vec2 turned = skSlope( soil2 );
		vec2 back = vec2( turned.x * 0.8 - turned.y * 0.6, turned.x * 0.6 + turned.y * 0.8 );
		float pick = smoothstep( 0.35, 0.65, broad.a );
		soil = mix( soil, vec4( back * 0.5 + 0.5, soil2.ba ), pick );
	#endif
	vec3 rockGrad;
	vec4 stone = skProject( ${detailIndex('rock')}.0, p * 0.17, skN, rockGrad );

	// Height-based blending gives broken edges instead of cross-fades.
	float rockMask = smoothstep( 0.35, 0.65, rock + ( stone.a - soil.a ) * 0.45 * skNoiseAmt );
	float snowMask = 0.0;
	vec4 drift = vec4( 0.5 );
	if ( snow > 0.01 ) {
		drift = skTex( ${detailIndex('snow')}.0, p.xz * 0.13 );
		float ledge = mix( soil.a, stone.a, rockMask );
		snowMask = smoothstep( 0.3, 0.6, snow + ( ledge - 0.5 ) * 0.5 * skNoiseAmt - cliff * 0.35 );
	}

	vec3 base = skHasTint ? vTint : mix( vec3( 0.12, 0.17, 0.06 ), vec3( 0.2, 0.185, 0.165 ), rockMask );
	float macro = 0.72 + broad.a * 0.56;
	vec3 soilCol = base * mix( 1.0, macro * ( 0.45 + soil.a * 1.1 ), skNoiseAmt );
	// Dry, yellowed patches.
	soilCol = mix( soilCol, soilCol * vec3( 1.28, 1.08, 0.74 ), smoothstep( 0.5, 0.72, broad.b ) * 0.6 * skNoiseAmt );
	vec3 rockBase = mix( base, vec3( dot( base, vec3( 0.333 ) ) ) * vec3( 1.04, 1.0, 0.95 ), 0.55 );
	vec3 rockCol = rockBase * mix( 1.0, ( 0.4 + stone.a * 1.15 ) * ( 0.8 + broad.a * 0.4 ), skNoiseAmt );
	vec3 snowCol = mix( base, vec3( 0.76, 0.81, 0.87 ), 0.85 ) * mix( 1.0, 0.9 + drift.a * 0.18, skNoiseAmt );
	diffuseColor.rgb *= mix( mix( soilCol, rockCol, rockMask ), snowCol, snowMask );

	vec2 soilSlope = skSlope( soil );
	vec2 driftSlope = skSlope( drift );
	skGrad = mix( vec3( soilSlope.x, 0.0, soilSlope.y ) * 0.42, rockGrad * 1.15, rockMask );
	skGrad = mix( skGrad, vec3( driftSlope.x, 0.0, driftSlope.y ) * 1.5 + skGrad * 0.12, snowMask );

	float dry = mix( 0.8 + soil.b * 0.25, 0.62 + stone.b * 0.5, rockMask );
	dry = mix( dry, 0.45 + drift.b * 0.45, snowMask );
	// Wet banks: water fills the hollows first, darkens the ground and shines.
	float film = smoothstep( 0.1, 0.75, wet * 1.25 - ( mix( soil.a, stone.a, rockMask ) - 0.5 ) * 0.5 ) * ( 1.0 - snowMask );
	skRough = mix( dry, 0.1, film );
	diffuseColor.rgb *= 1.0 - 0.5 * film * skRoughAmt;
	skGrad *= 1.0 - 0.72 * film;
	skSnow = snowMask;

	// Far away the tiles only add noise.
	float far = smoothstep( 50.0, 170.0, vViewPosition.z );
	skGrad *= 1.0 - far * 0.65;
  `,
  fragmentPars: SSS_PARS,
  lighting: SNOW_LIGHTING,
};

const ROCK: SurfaceProgram = {
  key: 'rock',
  surface: PROP('rock', '0.32', 'vec3( 0.42 + t.a * 1.12 )', '0.55 + t.b * 0.6'),
};
const STONE: SurfaceProgram = {
  key: 'stone',
  surface: PROP('stone', '0.3', 'vec3( 0.42 + t.a * 1.05 ) * mix( vec3( 0.92, 1.0, 0.86 ), vec3( 1.05, 1.0, 0.94 ), t.b )', '0.55 + t.b * 0.55'),
};
const BARK: SurfaceProgram = {
  key: 'bark',
  surface: PROP('bark', 'vec3( 0.8, 0.45, 0.8 )', 'vec3( 0.3 + t.a * 1.35 )', '0.62 + t.b * 0.5'),
};
const WOOD: SurfaceProgram = {
  key: 'wood',
  surface: PROP('wood', '0.5', 'vec3( 0.42 + t.a * 1.2 )', '0.5 + t.b * 0.6'),
};
const SNOW: SurfaceProgram = {
  key: 'snow',
  surface: PROP('snow', '0.2', 'vec3( 0.92 + t.a * 0.15 )', '0.42 + t.b * 0.45') + 'skSnow = 1.0; skGrad *= 1.3;',
  fragmentPars: SSS_PARS,
  lighting: SNOW_LIGHTING,
};
const ICE: SurfaceProgram = {
  key: 'ice',
  surface:
    PROP('ice', '0.16', 'mix( vec3( 0.55, 0.78, 0.95 ), vec3( 1.25, 1.12, 1.05 ), smoothstep( 0.45, 0.95, t.a ) )', '0.05 + t.b * 0.42') +
    'skGrad *= 0.7;',
  fragmentPars: SSS_PARS,
  // Light entering the ice glows blue on the far side.
  lighting: /* glsl */ `
	{
		vec3 L = skKeyDir();
		float back = pow( max( dot( geometryViewDir, - normalize( L + geometryNormal * 0.6 ) ), 0.0 ), 3.0 );
		float wrap = max( ( dot( geometryNormal, L ) + 0.6 ) / 1.6, 0.0 );
		reflectedLight.directDiffuse += skSssAmt * skKeyColor() * RECIPROCAL_PI * mix( 0.35, 1.0, SK_KEY_SHADE )
			* vec3( 0.10, 0.42, 0.62 ) * ( back * 1.1 + wrap * 0.22 );
	}
  `,
};

const FOLIAGE: SurfaceProgram = {
  key: 'foliage',
  defines: { SK_SWAY: 1, SK_EVEN_SIDES: 1 },
  vertexMain: /* glsl */ `
	{
		vec3 origin = modelMatrix[ 3 ].xyz;
		#ifdef USE_INSTANCING
			origin = ( modelMatrix * instanceMatrix[ 3 ] ).xyz;
		#endif
		float phase = fract( dot( origin.xz, vec2( 0.137, 0.291 ) ) ) * 6.283 + transformed.x * 0.6 + transformed.z * 0.5;
		// Height above the root bends more; geometry merged in world space falls back to a small sway.
		float reach = clamp( transformed.y * 0.14, 0.12, 1.0 );
		vec3 bend = skWind( origin + transformed, phase ) * reach * 0.3;
		#ifdef USE_INSTANCING
			bend = bend * mat3( instanceMatrix ) / max( dot( instanceMatrix[ 0 ].xyz, instanceMatrix[ 0 ].xyz ), 1e-4 );
		#endif
		transformed += bend;
	}
  `,
  surface: /* glsl */ `
	diffuseColor.rgb *= skTint;
	vec4 t = skProject( ${detailIndex('ground')}.0, vObjPos * 0.9, skN, skGrad );
	vec3 vary = mix( vec3( 0.55, 0.68, 0.6 ), vec3( 1.42, 1.28, 0.95 ), t.a );
	diffuseColor.rgb *= mix( vec3( 1.0 ), vary, skNoiseAmt );
	skGrad *= 0.9;
	skRough = 0.55 + t.b * 0.45;
  `,
  fragmentPars: SSS_PARS,
  lighting: TRANSMISSION('1.0'),
};

const CLOTH: SurfaceProgram = {
  key: 'cloth',
  defines: { SK_SWAY: 1 },
  vertexMain: /* glsl */ `
	{
		// Flags hang from the top edge (uv.y = 1) and ripple more towards the free edge.
		vec3 origin = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
		#ifdef USE_INSTANCING
			origin = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
		#endif
		float loose = 1.0 - clamp( uv.y, 0.0, 1.0 );
		float t = uSk[5].z;
		float power = 0.25 + uSk[4].w * 0.8;
		float a = uv.x * 5.0 + loose * 4.0 - t * ( 4.0 + uSk[4].w * 3.0 ) + dot( origin.xz, vec2( 0.35, 0.21 ) );
		float wave = sin( a ) * 0.65 + sin( a * 2.3 + 1.7 ) * 0.3;
		vec3 push = normal * wave * 0.16 * power * loose;
		push += vec3( 0.0, 0.10, 0.0 ) * power * loose * loose;
		transformed += push;
		float slope = ( cos( a ) * 0.65 + cos( a * 2.3 + 1.7 ) * 0.69 ) * 0.16 * power;
		objectNormal = normalize( objectNormal + vec3( slope * 1.6 * loose, slope * 1.2, slope * 0.8 * loose ) );
	}
  `,
  surface: /* glsl */ `
	diffuseColor.rgb *= skTint;
	vec4 t = skProject( ${detailIndex('cloth')}.0, vObjPos * 1.6, skN, skGrad );
	diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.68 + t.a * 0.64 ), skNoiseAmt );
	skRough = 0.72 + t.a * 0.25;
	skGrad *= 0.6;
  `,
  fragmentPars: SSS_PARS,
  lighting: TRANSMISSION('1.35'),
};

export function createMaterialSystem(detail: THREE.IUniform<THREE.DataArrayTexture>): MaterialSystem {
  const cache = new Map<string, THREE.Material>();
  const extended: THREE.MeshStandardMaterial[] = [];
  let cheap = false;

  const extend = (material: THREE.MeshStandardMaterial, program: SurfaceProgram): THREE.MeshStandardMaterial => {
    extended.push(material);
    // Shared by everything that uses the library: a module cleaning up its own
    // meshes must not throw away the compiled programs. dispose() below does.
    material.dispose = () => {};
    material.defines = { ...material.defines, ...program.defines };
    if (cheap) material.defines.SK_CHEAP = 1;
    material.customProgramCacheKey = () => `shikhar:${program.key}`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSk = { value: globals };
      shader.uniforms.tDetail = detail;
      if (program.uniforms) Object.assign(shader.uniforms, program.uniforms);
      let vertex = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_PARS}\n${program.vertexPars ?? ''}`);
      if (program.defines?.SK_SWAY) {
        // Cloth bends its normal, which has to happen before three transforms it.
        vertex = vertex
          .replace('#include <begin_vertex>', '')
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n#include <begin_vertex>\n${VERTEX_MAIN}\n${program.vertexMain}`);
      } else if (program.defines?.SK_TERRAIN) {
        vertex = vertex.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\n${VERTEX_MAIN}\n${program.vertexMain}\nvObjPos = skWorld.xyz;\nvObjNormal = mat3( modelMatrix ) * objectNormal;`,
        );
      } else {
        vertex = vertex.replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}\n${program.vertexMain ?? ''}`);
      }
      shader.vertexShader = vertex;
      // The surface program applies the colour attribute itself; with vertexColors
      // switched on three would multiply it in a second time. Instance colours stay.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	vColor.rgb = vec3( 1.0 );
	#ifdef USE_INSTANCING_COLOR
		vColor.rgb *= instanceColor.rgb;
	#endif
#endif`,
      );
      let fragment = shader.fragmentShader
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAGMENT_PARS}\n${program.fragmentPars ?? ''}`)
        .replace('#include <roughnessmap_fragment>', SURFACE_BLOCK(program.surface))
        .replace('#include <normal_fragment_maps>', NORMAL_BLOCK)
        .replace('#include <aomap_fragment>', AO_BLOCK);
      if (program.defines?.SK_EVEN_SIDES) {
        // Undo three's flip for back faces: grass and leaves carry normals of the whole
        // plant, so both sides of a blade have to be lit alike.
        fragment = fragment.replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
#if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )
	normal *= faceDirection;
	nonPerturbedNormal = normal;
#endif`,
        );
      }
      if (program.lighting) fragment = fragment.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${program.lighting}`);
      if (program.indirect) fragment = fragment.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${program.indirect}`);
      if (program.final) fragment = fragment.replace('#include <opaque_fragment>', `${program.final}\n#include <opaque_fragment>`);
      shader.fragmentShader = fragment;
    };
    return material;
  };

  const cached = (key: string, make: () => THREE.Material): THREE.Material => {
    let material = cache.get(key);
    if (!material) {
      material = make();
      material.name = `render.${key}`;
      cache.set(key, material);
    }
    return material;
  };
  const hex = (color: THREE.ColorRepresentation) => new THREE.Color(color).getHexString();
  const simple = (key: string, program: SurfaceProgram, color: number, roughness: number, extra?: THREE.MeshStandardMaterialParameters) =>
    cached(key, () => extend(new THREE.MeshStandardMaterial({ color, roughness, ...extra }), program));

  const library: MaterialLibrary = {
    terrain: () => simple('terrain', TERRAIN, 0xffffff, 0.92),
    rock: () => simple('rock', ROCK, 0x857d74, 0.88),
    snow: () => simple('snow', SNOW, 0xe2e8f0, 0.75),
    ice: () => simple('ice', ICE, 0xa9d8ea, 0.35),
    bark: () => simple('bark', BARK, 0x6a5340, 0.92),
    stone: () => simple('stone', STONE, 0x9d9584, 0.86),
    wood: () => simple('wood', WOOD, 0x80593a, 0.8),
    foliage: (tint = 0x4b7a3c) => {
      const key = hex(tint);
      return cached(`foliage:${key}`, () =>
        extend(new THREE.MeshStandardMaterial({ color: tint, roughness: 0.8, side: THREE.DoubleSide }), FOLIAGE),
      );
    },
    cloth: (tint = 0xd9482b) => {
      const key = hex(tint);
      return cached(`cloth:${key}`, () => extend(new THREE.MeshStandardMaterial({ color: tint, roughness: 0.85, side: THREE.DoubleSide }), CLOTH));
    },
    // A fresh, plain material per call: callers switch on vertex colours, change
    // sides or install their own onBeforeCompile, and dispose it themselves.
    standard: (opts) =>
      new THREE.MeshStandardMaterial({
        color: opts.color,
        roughness: opts.roughness ?? 0.8,
        metalness: opts.metalness ?? 0,
        emissive: opts.emissive ?? 0x000000,
        emissiveIntensity: opts.emissiveIntensity ?? 1,
        transparent: opts.transparent ?? false,
        opacity: opts.opacity ?? 1,
        flatShading: opts.flatShading ?? false,
      }),
  };

  return {
    library,
    extend,
    setCheap(next) {
      if (next === cheap) return;
      cheap = next;
      for (const material of extended) {
        if (cheap) material.defines!.SK_CHEAP = 1;
        else delete material.defines!.SK_CHEAP;
        material.needsUpdate = true;
      }
    },
    dispose() {
      for (const material of extended) THREE.Material.prototype.dispose.call(material);
      extended.length = 0;
      cache.clear();
    },
  };
}
