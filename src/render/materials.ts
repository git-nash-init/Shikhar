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
import { GLOBALS_GLSL, globals, isLite } from './shared';
import { ICE_TONES, LITE, LITE_AO_BLOCK, LITE_FRAGMENT_PARS, LITE_NORMAL_BLOCK, LITE_SURFACE_BLOCK, LITE_VERTEX_MAIN, LITE_VERTEX_PARS } from './liteSurfaces';
import { detailIndex } from './detailTextures';
import { PHOTO_SURFACES } from './photoAssets';
import { photoIndex, type PhotoName, type PhotoTextures } from './photoTextures';
import type { TierConfig } from './tiers';

export interface MaterialSystem {
  library: MaterialLibrary;
  /** Extends a standard material with one of the surface programs. */
  extend(material: THREE.MeshStandardMaterial, surface: SurfaceProgram): THREE.MeshStandardMaterial;
  /** Switches every library material to a tier's shaders; they compile when next drawn. */
  setSurfaces(surfaces: TierConfig['surfaces']): void;
  /** Low tier: the reflected surroundings, only for the materials that need a real reflection. */
  setReflections(environment: THREE.Texture | null, intensity: number): void;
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
  /** What the low tier does instead; parts left out are taken from the program itself. */
  lite?: Partial<SurfaceProgram>;
  /** Mirrors the surroundings also on the low tier. */
  glossy?: boolean;
}

const WIND = /* glsl */ `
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

const VERTEX_PARS = /* glsl */ `
${GLOBALS_GLSL}
#if ! defined( USE_COLOR ) && ! defined( USE_COLOR_ALPHA )
	attribute vec3 color;
#endif
attribute vec4 surface;
#ifdef SK_TERRAIN
	attribute vec4 cover;
	varying vec4 vCover;
#endif
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vTint;
varying vec4 vSurface;
${WIND}`;

const VERTEX_MAIN = /* glsl */ `
	#ifdef SK_TERRAIN
		vCover = cover;
	#endif
	vObjPos = transformed;
	#ifdef USE_INSTANCING
		// In metres, whatever the size of the copy.
		vObjPos *= length( instanceMatrix[ 1 ].xyz );
	#endif
	vObjNormal = objectNormal;
	// Missing attributes read as (0,0,0,1): treat black as "no tint", and w = 1 as unoccluded.
	vTint = color.rgb;
	vSurface = surface;
`;

const FRAGMENT_PARS = /* glsl */ `
#define SK_SURFACE
#ifdef SK_TERRAIN
	varying vec4 vCover;
#endif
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


// ------------------------------------------------- scanned surfaces
uniform highp sampler2DArray tScanColor;
uniform highp sampler2DArray tScanData;
const vec3 SK_MEAN[ ${PHOTO_SURFACES.length} ] = vec3[ ${PHOTO_SURFACES.length} ]( ${PHOTO_SURFACES.map((s) => `vec3( ${s.mean.map((v) => v.toFixed(4)).join(', ')} )`).join(', ')} );

struct SkScan {
	vec3 color; // linear
	float height;
	vec3 grad; // slope of the height field, object space
	float rough;
	float ao;
};

vec3 skDecode( vec3 c ) { return c * ( c * ( c * 0.305306011 + 0.682171111 ) + 0.012522878 ); }

// OpenGL normal to slope. Bounded: compressed normals can tip over the horizon.
vec2 skScanSlope( vec2 n ) {
	n = n * 2.0 - 1.0;
	return - n / sqrt( max( 1.0 - dot( n, n ), 0.12 ) );
}

void skRead( float layer, vec2 uv, vec2 dx, vec2 dy, out vec4 c, out vec4 d ) {
	c = textureGrad( tScanColor, vec3( uv, layer ), dx, dy );
	c.rgb = skDecode( c.rgb );
	d = textureGrad( tScanData, vec3( uv, layer ), dx, dy );
}

// Seen from above, for ground. dx and dy are the screen derivatives of p.
SkScan skGround( float layer, vec2 p, vec2 dx, vec2 dy, float scale, float turn ) {
	vec4 c, d;
	skRead( layer, p * scale, dx * scale, dy * scale, c, d );
	SkScan s;
	vec2 slope = skScanSlope( d.rg );
	#ifndef SK_CHEAP
		// A turned copy at another size takes over in patches, so no repeat lines up.
		if ( turn > 0.01 ) {
			vec4 c2, d2;
			mat2 r = mat2( 0.8, -0.6, 0.6, 0.8 );
			skRead( layer, r * p * scale * 0.71 + 0.37, r * dx * scale * 0.71, r * dy * scale * 0.71, c2, d2 );
			// Heights decide at the seam: the higher grain wins.
			float pick = smoothstep( 0.0, 0.3, turn * 1.3 - 0.15 + ( c2.a - c.a ) * 0.35 );
			c = mix( c, c2, pick );
			d.ba = mix( d.ba, d2.ba, pick );
			slope = mix( slope, skScanSlope( d2.rg ) * r, pick );
		}
	#endif
	s.color = c.rgb;
	s.height = c.a;
	s.grad = vec3( slope.x, 0.0, slope.y );
	s.rough = d.b;
	s.ao = d.a;
	return s;
}

// Projected along the main axis of n, and the runner-up unless SK_CHEAP.
SkScan skProjectScan( float layer, vec3 p, vec3 n ) {
	vec3 a = abs( n );
	bool ax = a.x >= a.y && a.x >= a.z;
	bool ay = ! ax && a.y >= a.z;
	vec3 dx = dFdx( p );
	vec3 dy = dFdy( p );
	vec4 c, d;
	skRead( layer, ax ? p.zy : ( ay ? p.xz : p.xy ), ax ? dx.zy : ( ay ? dx.xz : dx.xy ), ax ? dy.zy : ( ay ? dy.xz : dy.xy ), c, d );
	vec2 s = skScanSlope( d.rg );
	SkScan o;
	o.color = c.rgb;
	o.height = c.a;
	o.rough = d.b;
	o.ao = d.a;
	o.grad = ax ? vec3( 0.0, s.y, s.x ) : ( ay ? vec3( s.x, 0.0, s.y ) : vec3( s.x, s.y, 0.0 ) );
	#ifndef SK_CHEAP
		bool bx = ! ax && ( ay ? a.x >= a.z : a.x >= a.y );
		bool by = ! ay && ! bx && ( ax ? a.y >= a.z : true );
		float first = ax ? a.x : ( ay ? a.y : a.z );
		float second = bx ? a.x : ( by ? a.y : a.z );
		float w = clamp( ( second - 0.62 * first ) / max( first * 0.38, 1e-3 ), 0.0, 1.0 ) * 0.5;
		if ( w > 0.01 ) {
			vec4 c2, d2;
			skRead( layer, ( bx ? p.zy : ( by ? p.xz : p.xy ) ) + 0.37, bx ? dx.zy : ( by ? dx.xz : dx.xy ), bx ? dy.zy : ( by ? dy.xz : dy.xy ), c2, d2 );
			vec2 s2 = skScanSlope( d2.rg );
			w = clamp( w + ( c2.a - c.a ) * w, 0.0, 1.0 );
			o.color = mix( o.color, c2.rgb, w );
			o.height = mix( o.height, c2.a, w );
			o.rough = mix( o.rough, d2.b, w );
			o.ao = mix( o.ao, d2.a, w );
			o.grad = mix( o.grad, bx ? vec3( 0.0, s2.y, s2.x ) : ( by ? vec3( s2.x, 0.0, s2.y ) : vec3( s2.x, s2.y, 0.0 ) ), w );
		}
	#endif
	return o;
}

// Pulls a scan towards the colour the world asked for, keeping its own contrast and hue play.
vec3 skTowards( vec3 scan, int layer, vec3 wanted, float amount ) {
	vec3 mean = SK_MEAN[ layer ];
	vec3 detail = mix( mean, scan, skNoiseAmt );
	return detail * mix( vec3( 1.0 ), clamp( wanted / mean, 0.15, 4.0 ), amount );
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
		// Beyond the shadow map nothing says a tree stands in the shade of its neighbours: assume most do.
		float shade = mix( 0.2, 1.0, SK_KEY_SHADE ) * mix( 1.0, 0.3, smoothstep( 35.0, 110.0, vViewPosition.z ) );
		float ndl = dot( geometryNormal, L );
		// Light wraps around thin blades and leaks through from behind.
		float wrap = max( ( ndl + 0.5 ) / 2.25, 0.0 ) - max( ndl, 0.0 ) * 0.4444;
		float behind = max( dot( geometryViewDir, - normalize( L + geometryNormal * 0.35 ) ), 0.0 );
		float through = pow( behind, 5.0 ) * 1.8 + pow( behind, 2.0 ) * 0.5 + max( - ndl, 0.0 ) * 0.5;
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
				vec2 cell = floor( vObjPos.xz * 130.0 );
				float h = skHash( cell );
				vec3 facet = normalize( vec3( skHash( cell + 17.0 ), skHash( cell + 31.0 ), skHash( cell + 47.0 ) ) * 2.0 - 1.0 + geometryNormal * 1.6 );
				float flash = pow( max( dot( facet, normalize( L + geometryViewDir ) ), 0.0 ), 90.0 );
				reflectedLight.directSpecular += skSnow * near * shade * step( 0.9, h ) * flash * skKeyColor() * 2.2;
			}
		#endif
	}
`;

const scale = (name: PhotoName) => (1 / PHOTO_SURFACES[photoIndex(name)].metres).toFixed(4);

export const TERRAIN: SurfaceProgram = {
  key: 'terrain', lite: LITE.terrain,
  defines: { SK_TERRAIN: 1 },
  vertexMain: /* glsl */ `
	vec4 skWorld = modelMatrix * vec4( transformed, 1.0 );
  `,
  surface: /* glsl */ `
	vec3 p = vObjPos;
	vec2 dx = dFdx( p.xz );
	vec2 dy = dFdy( p.xz );
	float dist = vViewPosition.z;
	float snow = clamp( vSurface.x, 0.0, 1.0 );
	float rock = clamp( vSurface.y, 0.0, 1.0 );
	float wet = clamp( vSurface.z, 0.0, 1.0 );
	float cliff = 1.0 - smoothstep( 0.52, 0.74, skN.y );
	rock = max( rock, cliff * ( 1.0 - snow * 0.6 ) );

	vec4 broad = textureGrad( tDetail, vec3( p.xz * 0.021, ${detailIndex('ground')}.0 ), dx * 0.021, dy * 0.021 );
	vec3 base = skHasTint ? vTint : mix( vec3( 0.12, 0.17, 0.06 ), vec3( 0.2, 0.185, 0.165 ), rock );
	// The vertex colour already has the snow in it: take it out to see what lies below.
	vec3 under = max( ( base - snow * vec3( 0.82, 0.87, 0.93 ) ) / ( 1.02 - snow ), vec3( 0.015 ) );
	under = mix( under, vec3( 0.2, 0.18, 0.16 ), smoothstep( 0.12, 0.5, snow ) );

	// What the ground is made of, read from the colour the world painted: green is turf,
	// brown is earth (dark brown: needles), grey is shingle.
	float peak = max( under.r, max( under.g, under.b ) );
	float chroma = 1.0 - min( under.r, min( under.g, under.b ) ) / peak;
	float green = under.g / max( under.r, 1e-3 );
	// The world says what it knows (trodden earth, litter, stones, grass); colour answers for the rest.
	vec4 cover = clamp( vCover, 0.0, 1.0 );
	float unknown = clamp( 1.0 - dot( cover, vec4( 1.0 ) ), 0.0, 1.0 );
	float wTurf = smoothstep( 0.76, 0.99, green ) * smoothstep( 0.4, 0.6, chroma ) * ( 1.0 - smoothstep( 0.25, 0.6, snow ) );
	float wStones = max( 1.0 - smoothstep( 0.34, 0.6, chroma ), wet * 0.8 ) ;
	wTurf *= 1.0 - wStones;
	float earth = max( 1.0 - wTurf - wStones, 0.0 );
	float wNeedles = earth * ( 1.0 - smoothstep( 0.1, 0.16, dot( under, vec3( 0.3, 0.6, 0.1 ) ) ) );
	float wTrail = earth - wNeedles;
	wTurf = wTurf * unknown + cover.w * ( 1.0 - wet );
	wNeedles = wNeedles * unknown + cover.y * ( 1.0 - wet );
	wTrail = wTrail * unknown + cover.x;
	// Wet stones are river pebbles; dry ones broke off the cliff and are sharp.
	float wScree = cover.z * ( 1.0 - smoothstep( 0.05, 0.35, wet ) );
	wStones = max( wStones * unknown, wet * 0.8 ) + cover.z - wScree;

	float turn = smoothstep( 0.42, 0.58, broad.a ) * ( 1.0 - smoothstep( 60.0, 90.0, dist ) );
	// Tiles grow with distance: up close grains, far away patches.
	float size = dist < 26.0 ? 1.0 : ( dist < 95.0 ? 0.42 : 0.16 );
	float seam = min( abs( dist - 26.0 ) / 6.0, abs( dist - 95.0 ) / 20.0 );

	#ifdef SK_CHEAP
		// At most the two strongest soils; the rest would cost two fetches each for a hint of colour.
		float lead = max( max( max( wTurf, wNeedles ), max( wTrail, wScree ) ), wStones );
		float least = lead;
		{
			float runner = 0.0;
			float others[ 5 ] = float[ 5 ]( wTurf, wNeedles, wTrail, wScree, wStones );
			bool skipped = false;
			for ( int i = 0; i < 5; i ++ ) {
				if ( ! skipped && others[ i ] == lead ) skipped = true;
				else runner = max( runner, others[ i ] );
			}
			least = max( runner, lead * 0.12 );
		}
	#else
		const float least = 0.0;
	#endif

	vec3 soilCol = vec3( 0.0 );
	vec3 soilGrad = vec3( 0.0 );
	float soilRough = 0.0;
	float soilAo = 0.0;
	float soilHigh = 0.0;
	float total = 0.0;
	#define SK_SOIL( weight, layer, scale, amount ) \
		if ( weight > 0.03 && weight >= least && rock < 0.97 && snow < 0.98 ) { \
			SkScan s = skGround( float( layer ), p.xz, dx, dy, scale * size, turn ); \
			float w = weight * weight * ( s.height + 0.12 ); \
			soilCol += skTowards( s.color, layer, under, amount ) * w; \
			soilGrad += s.grad * w; soilRough += s.rough * w; soilAo += s.ao * w; soilHigh += s.height * w; total += w; \
		}
	SK_SOIL( wTurf, ${photoIndex('meadow')}, ${scale('meadow')}, 0.74 )
	SK_SOIL( wNeedles, ${photoIndex('forest')}, ${scale('forest')}, 0.45 )
	SK_SOIL( wTrail, ${photoIndex('trail')}, ${scale('trail')}, 0.5 )
	SK_SOIL( wScree, ${photoIndex('boulder')}, ${(Number(scale('boulder')) * 1.7).toFixed(4)}, 0.5 )
	SK_SOIL( wStones, ${photoIndex('pebbles')}, ${scale('pebbles')}, 0.45 )
	if ( total > 0.0 ) {
		float k = 1.0 / total;
		soilCol *= k; soilGrad *= k; soilRough *= k; soilAo *= k; soilHigh *= k;
	} else { soilCol = under; soilRough = 0.9; soilAo = 1.0; soilHigh = 0.5; }
	// Sun-bleached and lush patches many metres across.
	float macro = 0.74 + broad.a * 0.52;
	soilCol *= mix( vec3( 1.0 ), macro * mix( vec3( 1.0 ), vec3( 1.2, 1.04, 0.78 ), smoothstep( 0.5, 0.72, broad.b ) * 0.6 ), skNoiseAmt );

	float rockMask = 0.0;
	SkScan face;
	face.color = under; face.grad = vec3( 0.0 ); face.rough = 0.9; face.ao = 1.0; face.height = 0.5;
	if ( rock > 0.02 ) {
		// Cliffs carry the same fractures at two sizes: whole faces far away, cracks up close.
		float wide = smoothstep( 34.0, 60.0, dist );
		if ( wide < 0.99 ) face = skProjectScan( ${photoIndex('cliff')}.0, p * ${scale('cliff')}, skN );
		if ( wide > 0.01 ) {
			SkScan far = skProjectScan( ${photoIndex('cliff')}.0, p.yzx * ${(Number(scale('cliff')) * 0.27).toFixed(4)}, skN.yzx );
			far.grad = far.grad.zxy;
			face.color = mix( face.color, far.color, wide );
			face.grad = mix( face.grad, far.grad, wide );
			face.rough = mix( face.rough, far.rough, wide );
			face.ao = mix( face.ao, far.ao, wide );
			face.height = mix( face.height, far.height, wide );
		}
		// Earth and turf stay in the hollows of the rock.
		rockMask = smoothstep( 0.36, 0.62, rock + ( face.height - soilHigh ) * 0.42 * skNoiseAmt );
	}
	vec3 rockBase = mix( under, vec3( dot( under, vec3( 0.333 ) ) ) * vec3( 1.03, 1.0, 0.96 ), 0.5 );
	vec3 rockCol = skTowards( face.color, ${photoIndex('cliff')}, rockBase, 0.72 ) * mix( 1.0, 0.8 + broad.a * 0.4, skNoiseAmt );

	float snowMask = 0.0;
	SkScan drift;
	drift.color = vec3( 0.4 ); drift.grad = vec3( 0.0 ); drift.rough = 0.8; drift.ao = 1.0; drift.height = 0.5;
	float packed = 0.0;
	if ( snow > 0.01 ) {
		// Trodden snow is bluer in the vertex colour.
		packed = 1.0 - smoothstep( 0.72, 0.84, base.r / max( base.b, 1e-3 ) );
		packed = packed > 0.5 ? 1.0 : 0.0;
		drift = skGround( packed > 0.5 ? ${photoIndex('packed')}.0 : ${photoIndex('snow')}.0, p.xz, dx, dy, ( packed > 0.5 ? ${scale('packed')} : ${scale('snow')} ) * size, turn );
		float ledge = mix( soilHigh, face.height, rockMask );
		snowMask = smoothstep( 0.3, 0.55, snow + ( 0.5 - ledge ) * 0.55 * skNoiseAmt - cliff * 0.3 );
	}
	vec3 snowMean = packed > 0.5 ? SK_MEAN[ ${photoIndex('packed')} ] : SK_MEAN[ ${photoIndex('snow')} ];
	vec3 snowCol = mix( base, vec3( 0.71, 0.76, 0.82 ), 0.75 ) * mix( vec3( 1.0 ), mix( vec3( 1.0 ), drift.color / snowMean, 0.8 ) * mix( vec3( 0.86, 0.91, 1.0 ), vec3( 1.03, 1.02, 1.0 ), smoothstep( 0.35, 0.65, broad.a ) ), skNoiseAmt );

	diffuseColor.rgb *= mix( mix( soilCol, rockCol, rockMask ), snowCol, snowMask );
	// Long wind ripples under the scanned grain.
	vec2 ripple = skSlope( textureGrad( tDetail, vec3( p.xz * 0.13, ${detailIndex('snow')}.0 ), dx * 0.13, dy * 0.13 ) );
	skGrad = mix( soilGrad * 0.85, face.grad * 1.05, rockMask );
	skGrad = mix( skGrad, drift.grad * 1.0 - vec3( ripple.x, 0.0, ripple.y ) * 1.0 + skGrad * 0.1, snowMask );
	float dry = mix( mix( mix( soilRough, 1.0, 0.4 ), face.rough, rockMask ), 0.35 + drift.rough * 0.45, snowMask );
	skAo *= mix( 1.0, mix( mix( soilAo, face.ao, rockMask ), mix( 1.0, drift.ao, 0.8 ), snowMask ), skAoAmt * 0.9 );

	// Wet banks: water fills the hollows first, darkens the ground and shines.
	float film = smoothstep( 0.1, 0.75, wet * 1.25 - ( mix( soilHigh, face.height, rockMask ) - 0.5 ) * 0.6 ) * ( 1.0 - snowMask );
	skRough = mix( dry, 0.14, film * 0.9 );
	diffuseColor.rgb *= 1.0 - 0.55 * film * skRoughAmt;
	skGrad *= 1.0 - 0.45 * film;
	skSnow = snowMask;

	// Far away, and where the tile changes size, the relief only adds noise.
	skGrad *= ( 1.0 - smoothstep( 60.0, 200.0, dist ) * 0.6 ) * mix( 1.0, smoothstep( 0.0, 1.0, seam ), 1.0 - max( rockMask, 0.0 ) );
  `,
  fragmentPars: SSS_PARS,
  lighting: SNOW_LIGHTING,
};

/**
 * A scan wrapped around a prop. The mesh's colour is a tint of the scan: 1 is the scan
 * as photographed. Tints are kept from bleaching the scan or painting over its hue.
 */
const WRAP = (name: PhotoName, opts: { gain: readonly [number, number, number]; relief: number; close?: number; floor?: number; extra?: string }) => /* glsl */ `
	SkScan s = skProjectScan( ${photoIndex(name)}.0, vObjPos * ${scale(name)}, skN );
	#ifdef USE_INSTANCING_COLOR
		skTint *= vColor.rgb;
	#endif
	vec3 wrapTint = skTint * vec3( ${opts.gain.map((v) => v.toFixed(3)).join(', ')} );
	float wrapLuma = dot( wrapTint, vec3( 0.3, 0.6, 0.1 ) );
	wrapTint = mix( vec3( wrapLuma ), wrapTint, 0.6 ) * clamp( 1.0, ${(opts.floor ?? 0).toFixed(2)} / max( wrapLuma, 1e-3 ), 1.3 / max( wrapLuma, 1e-3 ) );
	#ifndef SK_CHEAP
		// Close up the same scan returns at grain size, so big faces never go blurry.
		float close = ( 1.0 - smoothstep( 5.0, 15.0, vViewPosition.z ) ) * ${(opts.close ?? 0).toFixed(2)};
		if ( close > 0.01 ) {
			SkScan grain = skProjectScan( ${photoIndex(name)}.0, vObjPos.yzx * ${(Number(scale(name)) * 4.3).toFixed(4)}, skN.yzx );
			s.color *= mix( vec3( 1.0 ), clamp( grain.color / SK_MEAN[ ${photoIndex(name)} ], 0.3, 2.2 ), close * 0.6 );
			s.grad += grain.grad.zxy * close * 0.75;
			s.ao *= mix( 1.0, grain.ao, close * 0.6 );
		}
	#endif
	diffuseColor.rgb = mix( SK_MEAN[ ${photoIndex(name)} ], s.color, skNoiseAmt ) * wrapTint;
	skRough = s.rough;
	skGrad = s.grad * ${opts.relief.toFixed(3)};
	skAo *= mix( 1.0, s.ao, skAoAmt * 0.9 );
	${opts.extra ?? ''}
`;

const ROCK: SurfaceProgram = {
  key: 'rock', lite: LITE.rock,
  surface: WRAP('boulder', {
    gain: [1, 1, 1],
    relief: 1.35,
    close: 1,
    // Lichen and old damp on what faces the sky.
    extra: /* glsl */ `
	vec4 patches = skTex( ${detailIndex('ground')}.0, vObjPos.xz * 0.31 + vObjPos.y * 0.17 );
	float lichen = smoothstep( 0.52, 0.66, patches.a ) * smoothstep( 0.1, 0.75, skN.y ) * skNoiseAmt;
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.62, 0.66, 0.5 ), lichen * 0.75 );
	diffuseColor.rgb *= mix( 1.0, 0.8 + patches.b * 0.4, skNoiseAmt );`,
  }),
};
const STONE: SurfaceProgram = {
  key: 'stone', lite: LITE.stone,
  surface: WRAP('masonry', { gain: [1.7, 1.66, 1.6], relief: 1.1, close: 0.6 }) + 'skRough = mix( skRough, 1.0, 0.45 );',
};
const BARK: SurfaceProgram = { key: 'bark', lite: LITE.bark, surface: WRAP('bark', { gain: [1.15, 1.15, 1.15], floor: 0.62, relief: 1.2 }) };
const WOOD: SurfaceProgram = { key: 'wood', lite: LITE.wood, surface: WRAP('planks', { gain: [1.35, 1.32, 1.28], floor: 0.55, relief: 1.0 }) + 'skRough = mix( skRough, 1.0, 0.25 );' };
const SNOW: SurfaceProgram = {
  key: 'snow', lite: LITE.snow,
  surface: /* glsl */ `
	SkScan s = skProjectScan( ${photoIndex('snow')}.0, vObjPos * ${scale('snow')}, skN );
	diffuseColor.rgb *= skTint * mix( vec3( 1.0 ), mix( vec3( 1.0 ), s.color / SK_MEAN[ ${photoIndex('snow')} ], 0.5 ), skNoiseAmt );
	skRough = 0.35 + s.rough * 0.45;
	skGrad = s.grad * 0.7;
	skAo *= mix( 1.0, s.ao, skAoAmt * 0.5 );
	skSnow = 1.0;
  `,
  fragmentPars: SSS_PARS,
  lighting: SNOW_LIGHTING,
};
const ICE: SurfaceProgram = {
  key: 'ice', lite: LITE.ice,
  surface: /* glsl */ `
	SkScan s = skProjectScan( ${photoIndex('boulder')}.0, vObjPos * 0.21, skN );
	vec3 g2;
	vec4 swell = skProject( ${detailIndex('ice')}.0, vObjPos * 0.16, skN, g2 );
	// The crack pattern again, deeper in: it slides against the surface as the view moves.
	float ndv = clamp( dot( normalize( vNormal ), normalize( vViewPosition ) ), 0.15, 1.0 );
	#ifndef SK_CHEAP
		vec3 inward = ( vec4( - normalize( vViewPosition ), 0.0 ) * viewMatrix ).xyz;
		SkScan deep = skProjectScan( ${photoIndex('boulder')}.0, ( vObjPos + inward * 0.55 / ndv ) * 0.13 + 0.4, skN );
		float veins = smoothstep( 0.55, 0.2, deep.height );
	#else
		float veins = 0.0;
	#endif
	float cracks = smoothstep( 0.42, 0.16, s.height );
	float white = smoothstep( 0.6, 0.95, swell.a );
	// Thick clear ice drinks the red; air bubbles and cracks scatter it back white.
	vec3 body = mix( SK_ICE_DEEP, SK_ICE_PALE, swell.a );
	body = mix( body, vec3( 0.5, 0.6, 0.66 ), veins * 0.5 );
	body = mix( body, SK_ICE_WHITE, clamp( cracks * 0.75 + white * 0.6, 0.0, 1.0 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, body, mix( 0.35, 1.0, skNoiseAmt ) ) * skTint;
	skRough = mix( 0.09, 0.55, clamp( cracks * 0.8 + white * 0.8 + ( s.rough - 0.85 ), 0.0, 1.0 ) );
	skGrad = s.grad * 0.35 - g2 * 0.35;
	skAo *= mix( 1.0, s.ao, skAoAmt * 0.4 );
  `,
  fragmentPars: `${ICE_TONES}${SSS_PARS}`,
  glossy: true,
  // Light entering the ice glows blue on the far side.
  lighting: /* glsl */ `
	{
		vec3 L = skKeyDir();
		float back = pow( max( dot( geometryViewDir, - normalize( L + geometryNormal * 0.6 ) ), 0.0 ), 3.0 );
		float wrap = max( ( dot( geometryNormal, L ) + 0.6 ) / 1.6, 0.0 );
		reflectedLight.directDiffuse += skSssAmt * ( skKeyColor() * RECIPROCAL_PI * mix( 0.35, 1.0, SK_KEY_SHADE )
			* SK_ICE_GLOW * ( back * 1.5 + wrap * 0.3 ) + uSk[6].rgb * SK_ICE_GLOW * 0.4 );
	}
  `,
};

const FOLIAGE: SurfaceProgram = {
  key: 'foliage', lite: LITE.foliage,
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
  key: 'cloth', lite: LITE.cloth,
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

export function createMaterialSystem(detail: THREE.IUniform<THREE.DataArrayTexture>, scans: Pick<PhotoTextures, 'color' | 'data'>): MaterialSystem {
  const cache = new Map<string, THREE.Material>();
  const extended: THREE.MeshStandardMaterial[] = [];
  const glossy: THREE.MeshStandardMaterial[] = [];
  let surfaces: TierConfig['surfaces'] = 'full';

  const define = (material: THREE.MeshStandardMaterial) => {
    const defines = material.defines!;
    delete defines.SK_CHEAP;
    delete defines.SK_LITE;
    if (surfaces === 'lite') defines.SK_LITE = 1;
    else if (surfaces === 'reduced') defines.SK_CHEAP = 1;
  };

  const extend = (material: THREE.MeshStandardMaterial, base: SurfaceProgram): THREE.MeshStandardMaterial => {
    extended.push(material);
    if (base.glossy) glossy.push(material);
    // Shared by everything that uses the library: a module cleaning up its own
    // meshes must not throw away the compiled programs. dispose() below does.
    material.dispose = () => {};
    material.defines = { ...material.defines, ...base.defines };
    define(material);
    material.customProgramCacheKey = () => `shikhar:${base.key}`;
    const before = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      shader.uniforms.uSk = { value: globals };
      shader.uniforms.tDetail = detail;
      shader.uniforms.tScanColor = scans.color;
      shader.uniforms.tScanData = scans.data;
      if (base.uniforms) Object.assign(shader.uniforms, base.uniforms);
      const lite = surfaces === 'lite';
      const sways = base.defines?.SK_SWAY !== undefined;
      // The sway belongs to the shape and runs on every tier.
      const program: SurfaceProgram = lite && base.lite ? { ...base, fragmentPars: undefined, ...base.lite, vertexMain: `${sways ? base.vertexMain : ''}\n${base.lite.vertexMain ?? ''}` } : base;
      const vertexPars = lite ? `${LITE_VERTEX_PARS}\n${WIND}` : VERTEX_PARS;
      const vertexMain = `${lite ? LITE_VERTEX_MAIN : VERTEX_MAIN}\n${program.vertexMain ?? ''}`;
      let vertex = shader.vertexShader.replace('#include <common>', `#include <common>\n${vertexPars}\n${program.vertexPars ?? ''}`);
      if (sways) {
        // Cloth bends its normal, which has to happen before three transforms it.
        vertex = vertex
          .replace('#include <begin_vertex>', '')
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n#include <begin_vertex>\n${vertexMain}`);
      } else {
        const after = base.defines?.SK_TERRAIN && !lite ? 'vObjPos = skWorld.xyz;\nvObjNormal = mat3( modelMatrix ) * objectNormal;' : '';
        vertex = vertex.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexMain}\n${after}`);
      }
      // The surface program applies the colour attribute itself; with vertexColors
      // switched on three would multiply it in a second time. Instance colours stay.
      shader.vertexShader = vertex.replace(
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
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${lite ? LITE_FRAGMENT_PARS : FRAGMENT_PARS}\n${program.fragmentPars ?? ''}`)
        .replace('#include <roughnessmap_fragment>', lite ? LITE_SURFACE_BLOCK(program.surface) : SURFACE_BLOCK(program.surface))
        .replace('#include <normal_fragment_maps>', lite ? LITE_NORMAL_BLOCK : NORMAL_BLOCK)
        .replace('#include <aomap_fragment>', lite ? LITE_AO_BLOCK : AO_BLOCK);
      if (base.defines?.SK_EVEN_SIDES) {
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
    standard: (opts) => {
      const material = new THREE.MeshStandardMaterial({
        color: opts.color,
        roughness: opts.roughness ?? 0.8,
        metalness: opts.metalness ?? 0,
        emissive: opts.emissive ?? 0x000000,
        emissiveIntensity: opts.emissiveIntensity ?? 1,
        transparent: opts.transparent ?? false,
        opacity: opts.opacity ?? 1,
        flatShading: opts.flatShading ?? false,
      });
      return material;
    },
  };

  return {
    library,
    extend,
    setSurfaces(next) {
      // Without the low tier's lighting in place its surfaces have nothing to stand on.
      const wanted = next === 'lite' && !isLite() ? 'reduced' : next;
      if (wanted === surfaces) return;
      surfaces = wanted;
      for (const material of extended) {
        define(material);
        THREE.Material.prototype.dispose.call(material);
        material.needsUpdate = true;
      }
    },
    setReflections(environment, intensity) {
      for (const material of glossy) {
        if (material.envMap !== environment) material.envMap = environment;
        material.envMapIntensity = intensity;
      }
    },
    dispose() {
      for (const material of extended) THREE.Material.prototype.dispose.call(material);
      extended.length = glossy.length = 0;
      cache.clear();
    },
  };
}
