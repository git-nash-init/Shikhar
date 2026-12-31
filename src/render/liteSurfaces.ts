/**
 * Surface programs of the low tier. Texture fetches per pixel, shadow lookup included:
 *
 *   terrain   2 on one plain soil, 3 where two surfaces meet, 4 within 25 m
 *   rock, masonry, bark, planks, snow   2, and 3 within 25 m
 *   foliage   1, plus the leaf atlas the world adds
 *   cloth 2, ice 3, water 3
 *
 * Whatever changes slowly (soil weights, tints, large patches) is worked out per vertex.
 * A scan is projected along one axis per triangle; that axis and the directions of the
 * projection arrive as `flat` varyings, which keeps the built-in texture filtering exact.
 */
import type { SurfaceProgram } from './materials';
import { detailIndex, type DetailLayer } from './detailTextures';
import { GLOBALS_GLSL } from './glsl';
import { PHOTO_SURFACES } from './photoAssets';

type Name = (typeof PHOTO_SURFACES)[number]['name'];
const at = (name: Name) => PHOTO_SURFACES.findIndex((s) => s.name === name);
const metres = (name: Name) => PHOTO_SURFACES[at(name)].metres;
const vec = (v: readonly number[]) => `vec3( ${v.map((n) => n.toFixed(4)).join(', ')} )`;
const mean = (name: Name) => vec(PHOTO_SURFACES[at(name)].mean);
const tile = (name: DetailLayer) => `${detailIndex(name)}.0`;

/** Metres per ground tile, shared by every soil so one coordinate serves them all. */
const SOIL_METRES = 2.5;

export const LITE_VERTEX_PARS = /* glsl */ `
${GLOBALS_GLSL}
#if ! defined( USE_COLOR ) && ! defined( USE_COLOR_ALPHA )
	attribute vec3 color;
#endif
attribute vec4 surface;
varying vec3 vObjPos;
varying vec4 vTint; // colour, baked occlusion
// view-space direction of the first texture axis; which axis the projection looks along
flat varying vec4 vAlongU;
flat varying vec4 vAlongV; // second axis; spare
flat varying vec3 vAxisX; // the object's own axes in view space
flat varying vec3 vAxisY;
`;

export const LITE_VERTEX_MAIN = /* glsl */ `
	vObjPos = transformed;
	mat3 skToView = mat3( modelViewMatrix );
	#ifdef USE_INSTANCING
		// In metres, whatever the size of the copy.
		vObjPos *= vec3( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 1 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
		skToView = skToView * mat3( instanceMatrix );
	#endif
	vec3 skN = objectNormal;
	vAxisX = normalize( skToView[ 0 ] );
	vAxisY = normalize( skToView[ 1 ] );
	{
		vec3 a = abs( skN );
		float axis = a.y >= max( a.x, a.z ) ? 1.0 : ( a.x >= a.z ? 0.0 : 2.0 );
		vAlongU = vec4( normalize( axis < 0.5 ? skToView[ 2 ] : skToView[ 0 ] ), axis );
		vAlongV = vec4( normalize( axis > 0.5 && axis < 1.5 ? skToView[ 2 ] : skToView[ 1 ] ), 0.0 );
	}
	// Missing attributes read as (0,0,0,1): black means "no tint", w = 1 unoccluded.
	bool skHasTint = dot( color.rgb, vec3( 1.0 ) ) > 0.0;
	vTint = vec4( skHasTint ? color.rgb : vec3( 1.0 ), mix( 1.0, surface.w, skAoAmt ) );
`;

export const LITE_FRAGMENT_PARS = /* glsl */ `
#define SK_SURFACE
${GLOBALS_GLSL}
uniform highp sampler2DArray tDetail;
uniform mediump sampler2DArray tScanColor;
uniform mediump sampler2DArray tScanData;
varying vec3 vObjPos;
varying vec4 vTint;
flat varying vec4 vAlongU;
flat varying vec4 vAlongV;
flat varying vec3 vAxisX;
flat varying vec3 vAxisY;
vec2 skSlope( vec4 t ) { return t.xy * 2.0 - 1.0; }
vec4 skTex( float layer, vec2 uv ) { return texture( tDetail, vec3( uv, layer ) ); }
vec3 skDecode( vec3 c ) { return c * ( c * ( c * 0.305306011 + 0.682171111 ) + 0.012522878 ); }
vec2 skScanSlope( vec2 n ) { n = n * 2.0 - 1.0; return - n / sqrt( max( 1.0 - dot( n, n ), 0.12 ) ); }
vec2 skFlat( vec3 p ) { return vAlongU.w > 1.5 ? p.xy : ( vAlongU.w > 0.5 ? p.xz : p.zy ); }
`;

export const LITE_SURFACE_BLOCK = (surface: string) => /* glsl */ `
	float skRough = roughness;
	vec2 skTilt = vec2( 0.0 );
	vec3 skGrad = vec3( 0.0 );
	float skSnow = 0.0;
	float skAo = vTint.a;
	vec3 skTint = vTint.rgb;
	vec3 skU = vAlongU.xyz;
	vec3 skV = vAlongV.xyz;
	{
		${surface}
	}
	float roughnessFactor = clamp( mix( roughness, skRough, skRoughAmt ), 0.06, 1.0 );
`;

export const LITE_NORMAL_BLOCK = /* glsl */ `
	normal = normalize( normal - ( skTilt.x * skU + skTilt.y * skV ) * skNormalAmt );
`;

export const LITE_AO_BLOCK = /* glsl */ `
	reflectedLight.indirectDiffuse *= skAo;
	reflectedLight.indirectSpecular *= skAo * skAo;
	reflectedLight.directDiffuse *= 0.7 + 0.3 * skAo;
	#include <aomap_fragment>
`;

/** Key light colour, direction and shadow, still in `directLight` after the light loop. */
const KEY = /* glsl */ `
		vec3 L = directLight.direction;
		float shade = clamp( dot( directLight.color, vec3( 1.0 ) ) / max( dot( uSk[7].rgb, vec3( 1.0 ) ), 1e-4 ), 0.0, 1.0 );
`;

/** Thin leaves and cloth: light wraps around and comes through from behind. */
const TRANSMISSION = (strength: string) => /* glsl */ `
	{
		${KEY}
		shade = mix( 0.2, 1.0, shade ) * mix( 1.0, 0.3, clamp( ( vViewPosition.z - 35.0 ) / 75.0, 0.0, 1.0 ) );
		float ndl = dot( geometryNormal, L );
		float wrap = max( ( ndl + 0.5 ) / 2.25, 0.0 ) - max( ndl, 0.0 ) * 0.4444;
		float behind = max( - dot( geometryViewDir, L ), 0.0 );
		behind *= behind;
		float through = behind * ( behind * 1.7 + 0.45 ) + max( - ndl, 0.0 ) * 0.5;
		// What comes through is a purer colour than what bounces off.
		vec3 deep = diffuseColor.rgb * ( 0.45 + diffuseColor.rgb * 1.6 );
		reflectedLight.directDiffuse += skSssAmt * shade * uSk[7].rgb * RECIPROCAL_PI * ( max( wrap, 0.0 ) * diffuseColor.rgb + through * deep * ${strength} );
	}
`;

const SNOW_LIGHTING = /* glsl */ `
	if ( skSnow > 0.01 ) {
		${KEY}
		float ndl = dot( geometryNormal, L );
		float wrap = max( ( ndl + 0.45 ) / 1.45, 0.0 );
		float lit = max( ndl, 0.0 ) * shade;
		vec3 scatter = uSk[7].rgb * vec3( 0.0455, 0.0775, 0.1337 ) * max( wrap * ( 0.35 + 0.65 * shade ) - lit, 0.0 );
		vec3 fill = uSk[6].rgb * vec3( 0.08, 0.16, 0.32 ) * ( 1.0 - lit );
		reflectedLight.directDiffuse += skSssAmt * skSnow * ( scatter + fill ) * diffuseColor.rgb;
	}
`;

/** Colours of glacier ice, shared with the other tiers: grey-blue, not cyan. */
export const ICE_TONES = /* glsl */ `
#define SK_ICE_DEEP vec3( 0.13, 0.235, 0.3 )
#define SK_ICE_PALE vec3( 0.33, 0.44, 0.5 )
#define SK_ICE_WHITE vec3( 0.7, 0.77, 0.82 )
#define SK_ICE_GLOW vec3( 0.08, 0.25, 0.39 )
`;

const TERRAIN_VARYINGS = /* glsl */ `
varying vec4 vSoilA; // turf, needles, trail, scree
varying vec4 vSoilB; // stones, rock, snow, large patches
varying vec4 vUnder; // colour below the snow, wetness
varying vec4 vSnowTone; // painted colour, warm patches
`;

const TERRAIN: Partial<SurfaceProgram> = {
  vertexPars: `${TERRAIN_VARYINGS}attribute vec4 cover;\nuniform highp sampler2DArray tDetail;`,
  vertexMain: /* glsl */ `
	vec3 skP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	{
		vObjPos = skP;
		float dist = - ( viewMatrix * vec4( skP, 1.0 ) ).z;
		float snow = clamp( surface.x, 0.0, 1.0 );
		float wet = clamp( surface.z, 0.0, 1.0 );
		float cliff = 1.0 - smoothstep( 0.52, 0.74, skN.y );
		float rock = max( clamp( surface.y, 0.0, 1.0 ), cliff * ( 1.0 - snow * 0.6 ) );
		vec2 broad = textureLod( tDetail, vec3( skP.xz * 0.021, ${tile('ground')} ), 2.0 ).ba;
		vec3 base = skHasTint ? color.rgb : mix( vec3( 0.12, 0.17, 0.06 ), vec3( 0.2, 0.185, 0.165 ), rock );
		vec3 under = max( ( base - snow * vec3( 0.82, 0.87, 0.93 ) ) / ( 1.02 - snow ), vec3( 0.015 ) );
		under = mix( under, vec3( 0.2, 0.18, 0.16 ), smoothstep( 0.12, 0.5, snow ) );
		// Same reading of the painted colour as on the other tiers (see TERRAIN in materials.ts).
		float peak = max( under.r, max( under.g, under.b ) );
		float chroma = 1.0 - min( under.r, min( under.g, under.b ) ) / peak;
		float green = under.g / max( under.r, 1e-3 );
		vec4 known = clamp( cover, 0.0, 1.0 );
		float unknown = clamp( 1.0 - dot( known, vec4( 1.0 ) ), 0.0, 1.0 );
		float turf = smoothstep( 0.76, 0.99, green ) * smoothstep( 0.4, 0.6, chroma ) * ( 1.0 - smoothstep( 0.25, 0.6, snow ) );
		float stones = max( 1.0 - smoothstep( 0.34, 0.6, chroma ), wet * 0.8 );
		turf *= 1.0 - stones;
		float earth = max( 1.0 - turf - stones, 0.0 );
		float needles = earth * ( 1.0 - smoothstep( 0.1, 0.16, dot( under, vec3( 0.3, 0.6, 0.1 ) ) ) );
		float trail = earth - needles;
		float scree = known.z * ( 1.0 - smoothstep( 0.05, 0.35, wet ) );
		vSoilA = vec4( turf * unknown + known.w * ( 1.0 - wet ), needles * unknown + known.y * ( 1.0 - wet ), trail * unknown + known.x, scree );
		vSoilB = vec4( max( stones * unknown, wet * 0.8 ) + known.z - scree, rock, snow - cliff * 0.3, broad.y );
		vUnder = vec4( under, wet );
		vSnowTone = vec4( base, smoothstep( 0.5, 0.72, broad.x ) * 0.6 );
		// Tiles grow with distance; the sign says trodden snow, which is bluer in the paint.
		float size = dist < 26.0 ? 1.0 : ( dist < 95.0 ? 0.42 : 0.16 );
		vAlongV.w = base.r / max( base.b, 1e-3 ) < 0.78 ? - size : size;
	}
  `,
  fragmentPars: `${TERRAIN_VARYINGS}
const vec3 SK_SOIL_MEAN[ 5 ] = vec3[ 5 ]( ${(['meadow', 'forest', 'trail', 'boulder', 'pebbles'] as const).map(mean).join(', ')} );
const vec2 SK_SOIL[ 5 ] = vec2[ 5 ]( ${([['meadow', 0.74], ['forest', 0.45], ['trail', 0.5], ['boulder', 0.5], ['pebbles', 0.45]] as const).map(([n, k]) => `vec2( ${at(n)}.0, ${k} )`).join(', ')} );
vec3 skSoil( vec3 scan, int soil ) {
	vec3 m = SK_SOIL_MEAN[ soil ];
	return mix( m, skDecode( scan ), skNoiseAmt ) * mix( vec3( 1.0 ), clamp( vUnder.rgb / m, 0.15, 4.0 ), SK_SOIL[ soil ].y );
}`,
  surface: /* glsl */ `
	float dist = vViewPosition.z;
	float rock = vSoilB.y;
	float snow = vSoilB.z;
	// The two strongest soils.
	int first = 0; int second = 0;
	float w1 = vSoilA.x; float w2 = 0.0;
	#define SK_PICK( weight, index ) if ( weight > w1 ) { second = first; w2 = w1; first = index; w1 = weight; } else if ( weight > w2 ) { second = index; w2 = weight; }
	SK_PICK( vSoilA.y, 1 )
	SK_PICK( vSoilA.z, 2 )
	SK_PICK( vSoilA.w, 3 )
	SK_PICK( vSoilB.x, 4 )
	bool snowy = snow > 0.45;
	bool trodden = vAlongV.w < 0.0;
	vec2 at = skFlat( vObjPos );
	{
		// Sheer walls whose corners carry the normals of the ground above would smear downwards.
		vec3 face = cross( dFdx( vObjPos ), dFdy( vObjPos ) );
		if ( vAlongU.w > 0.5 && vAlongU.w < 1.5 && abs( face.y ) < 0.4 * length( face ) ) {
			bool side = abs( face.x ) > abs( face.z );
			at = side ? vObjPos.zy : vObjPos.xy;
			skU = viewMatrix[ side ? 2 : 0 ].xyz;
			skV = viewMatrix[ 1 ].xyz;
		}
	}
	vec2 uv = at * ( abs( vAlongV.w ) * ${(1 / SOIL_METRES).toFixed(4)} );
	vec2 dx = dFdx( uv ) * 0.7;
	vec2 dy = dFdy( uv ) * 0.7;
	float drift = trodden ? ${at('packed')}.0 : ${at('snow')}.0;
	vec4 a = texture( tScanColor, vec3( uv, snowy ? drift : SK_SOIL[ first ].x ), -0.5 );
	// The other half of the blend: rock, or the soil below thin snow, or the second soil.
	bool rocky = rock > 0.05;
	vec4 b = vec4( 0.0, 0.0, 0.0, 0.5 );
	bool more = rocky || ( snowy ? snow < 0.85 : w2 > 0.12 * w1 );
	if ( more ) {
		float k = rocky ? ${(SOIL_METRES / metres('cliff')).toFixed(4)} : 1.0;
		b = textureGrad( tScanColor, vec3( uv * k, rocky ? ${at('cliff')}.0 : SK_SOIL[ snowy ? first : second ].x ), dx * k, dy * k );
	}

	vec3 soil = vUnder.rgb;
	float high = 0.5;
	if ( ! snowy ) {
		soil = skSoil( a.rgb, first );
		high = a.a;
		if ( more && ! rocky ) {
			float k2 = w2 * w2 * ( b.a + 0.12 );
			k2 /= k2 + w1 * w1 * ( a.a + 0.12 );
			soil = mix( soil, skSoil( b.rgb, second ), k2 );
			high = mix( high, b.a, k2 );
		}
	} else if ( more && ! rocky ) {
		soil = skSoil( b.rgb, first );
		high = b.a;
	}
	soil *= mix( vec3( 1.0 ), ( 0.74 + vSoilB.w * 0.52 ) * mix( vec3( 1.0 ), vec3( 1.2, 1.04, 0.78 ), vSnowTone.a ), skNoiseAmt );

	float rockMask = 0.0;
	if ( rocky ) {
		rockMask = smoothstep( 0.36, 0.62, rock + ( b.a - high ) * 0.42 * skNoiseAmt );
		vec3 grey = mix( vUnder.rgb, dot( vUnder.rgb, vec3( 0.333 ) ) * vec3( 1.03, 1.0, 0.96 ), 0.5 );
		vec3 m = ${mean('cliff')};
		vec3 face = mix( m, skDecode( b.rgb ), skNoiseAmt ) * mix( vec3( 1.0 ), clamp( grey / m, 0.15, 4.0 ), 0.72 );
		soil = mix( soil, face * mix( 1.0, 0.8 + vSoilB.w * 0.4, skNoiseAmt ), rockMask );
		high = mix( high, b.a, rockMask );
	}
	float snowMask = 0.0;
	if ( snow > 0.02 ) {
		snowMask = smoothstep( 0.3, 0.55, snow + ( 0.5 - high ) * 0.55 * skNoiseAmt );
		vec3 grain = snowy ? mix( vec3( 1.0 ), skDecode( a.rgb ) / ( trodden ? ${mean('packed')} : ${mean('snow')} ), 0.8 ) : vec3( 1.0 );
		vec3 white = mix( vSnowTone.rgb, vec3( 0.71, 0.76, 0.82 ), 0.75 )
			* mix( vec3( 1.0 ), grain * mix( vec3( 0.86, 0.91, 1.0 ), vec3( 1.03, 1.02, 1.0 ), smoothstep( 0.35, 0.65, vSoilB.w ) ), skNoiseAmt );
		soil = mix( soil, white, snowMask );
	}
	diffuseColor.rgb *= soil;
	skSnow = snowMask;
	// Hollows are darker: the height in the scan's alpha says where they are.
	skAo *= mix( 1.0, 0.62 + 0.38 * smoothstep( 0.05, 0.5, mix( high, a.a, snowMask ) ), skAoAmt );
	skRough = mix( 0.92, 0.72, snowMask );

	float near = 1.0 - smoothstep( 14.0, 25.0, dist );
	if ( near > 0.0 ) {
		// Relief and shine only where they can be made out, and only of what lies on top.
		bool face = rockMask > 0.5 && snowMask < 0.5;
		float k = face ? ${(SOIL_METRES / metres('cliff')).toFixed(4)} : 1.0;
		vec4 d = textureGrad( tScanData, vec3( uv * k, face ? ${at('cliff')}.0 : ( snowMask > 0.5 ? drift : SK_SOIL[ first ].x ) ), dx * k, dy * k );
		skTilt = skScanSlope( d.rg ) * near * 0.85;
		skRough = mix( skRough, mix( d.b, 0.95, 0.3 ), near );
	}
	// Wet banks: water fills the hollows first, darkens the ground and shines.
	if ( vUnder.w > 0.05 ) {
		float film = smoothstep( 0.1, 0.75, vUnder.w * 1.25 - ( high - 0.5 ) * 0.6 ) * ( 1.0 - snowMask );
		skRough = mix( skRough, 0.14, film * 0.9 );
		diffuseColor.rgb *= 1.0 - 0.55 * film * skRoughAmt;
		skTilt *= 1.0 - 0.45 * film;
	}
  `,
  lighting: SNOW_LIGHTING,
};

/** A scan around a prop. The tint is worked out per vertex, as in WRAP in materials.ts. */
const wrap = (name: Name, o: { gain?: number; relief: number; rough: number; floor?: number; extra?: string; vertex?: string }): Partial<SurfaceProgram> => ({
  vertexMain: /* glsl */ `
	{
		#ifdef USE_INSTANCING_COLOR
			vTint.rgb *= instanceColor.rgb;
		#endif
		vec3 tint = vTint.rgb * ${(o.gain ?? 1).toFixed(3)};
		float luma = dot( tint, vec3( 0.3, 0.6, 0.1 ) );
		vTint.rgb = mix( vec3( luma ), tint, 0.6 ) * clamp( 1.0, ${(o.floor ?? 0).toFixed(2)} / max( luma, 1e-3 ), 1.3 / max( luma, 1e-3 ) );
		${o.vertex ?? ''}
	}
  `,
  surface: /* glsl */ `
	vec2 at = skFlat( vObjPos );
	{
		// Along the axis this face looks at. Its corners share their normals with other faces, and
		// an axis taken from one of them draws the scan out into streaks.
		vec3 face = abs( cross( dFdx( vObjPos ), dFdy( vObjPos ) ) );
		vec3 skW = normalize( cross( vAxisX, vAxisY ) );
		if ( face.y >= max( face.x, face.z ) ) { at = vObjPos.xz; skU = vAxisX; skV = skW; }
		else if ( face.x >= face.z ) { at = vObjPos.zy; skU = skW; skV = vAxisY; }
		else { at = vObjPos.xy; skU = vAxisX; skV = vAxisY; }
	}
	vec2 uv = at * ${(1 / metres(name)).toFixed(4)};
	vec2 dx = dFdx( uv );
	vec2 dy = dFdy( uv );
	vec4 c = texture( tScanColor, vec3( uv, ${at(name)}.0 ) );
	diffuseColor.rgb = mix( ${mean(name)}, skDecode( c.rgb ), skNoiseAmt ) * skTint;
	skAo *= mix( 1.0, 0.6 + 0.4 * smoothstep( 0.0, 0.5, c.a ), skAoAmt );
	skRough = ${o.rough.toFixed(3)};
	float near = 1.0 - smoothstep( 14.0, 25.0, vViewPosition.z );
	if ( near > 0.0 ) {
		vec4 d = textureGrad( tScanData, vec3( uv, ${at(name)}.0 ), dx, dy );
		skTilt = skScanSlope( d.rg ) * near * ${o.relief.toFixed(3)};
		skRough = mix( skRough, d.b, near * 0.6 );
	}
	${o.extra ?? ''}
  `,
});

export const LITE: Record<string, Partial<SurfaceProgram>> = {
  terrain: TERRAIN,
  rock: wrap('boulder', {
    relief: 1.2,
    rough: 0.9,
    // Lichen and old damp on what faces the sky, in patches.
    vertex: 'float patch_ = 0.5 + 0.5 * sin( dot( vObjPos, vec3( 2.1, 1.3, 1.7 ) ) ) * sin( vObjPos.x * 1.1 - vObjPos.z * 1.9 ); vTint.rgb *= mix( vec3( 1.0 ), mix( vec3( 1.02 ), vec3( 0.72, 0.75, 0.62 ), patch_ * smoothstep( 0.1, 0.75, skN.y ) ), skNoiseAmt );',
  }),
  stone: wrap('masonry', { gain: 1.6, relief: 1.0, rough: 0.8 }),
  bark: wrap('bark', { gain: 1.15, floor: 0.62, relief: 1.1, rough: 0.92 }),
  wood: wrap('planks', { gain: 1.3, floor: 0.55, relief: 0.9, rough: 0.78 }),
  snow: {
    surface: /* glsl */ `
	vec4 c = texture( tScanColor, vec3( skFlat( vObjPos ) * ${(1 / metres('snow')).toFixed(4)}, ${at('snow')}.0 ) );
	diffuseColor.rgb *= skTint * mix( vec3( 1.0 ), mix( vec3( 1.0 ), skDecode( c.rgb ) / ${mean('snow')}, 0.5 ), skNoiseAmt );
	skAo *= mix( 1.0, 0.75 + 0.25 * smoothstep( 0.1, 0.5, c.a ), skAoAmt );
	skRough = 0.72;
	skSnow = 1.0;
    `,
    lighting: SNOW_LIGHTING,
  },
  ice: {
    vertexPars: 'varying float vSwell;',
    vertexMain: 'vSwell = 0.5 + 0.25 * sin( dot( vObjPos, vec3( 0.9, 1.4, 0.7 ) ) ) + 0.25 * sin( dot( vObjPos, vec3( -0.6, 0.5, 1.3 ) ) + 1.7 );',
    fragmentPars: `${ICE_TONES}varying float vSwell;`,
    surface: /* glsl */ `
	vec4 c = texture( tScanColor, vec3( skFlat( vObjPos ) * 0.21, ${at('boulder')}.0 ) );
	float cracks = smoothstep( 0.42, 0.16, c.a );
	float white = clamp( cracks * 0.75 + smoothstep( 0.72, 1.0, vSwell ) * 0.6, 0.0, 1.0 );
	vec3 body = mix( mix( SK_ICE_DEEP, SK_ICE_PALE, vSwell ), SK_ICE_WHITE, white );
	diffuseColor.rgb = mix( diffuseColor.rgb, body, mix( 0.35, 1.0, skNoiseAmt ) ) * skTint;
	skRough = mix( 0.12, 0.55, white );
	skAo *= mix( 1.0, 0.8 + 0.2 * smoothstep( 0.1, 0.5, c.a ), skAoAmt );
    `,
    lighting: /* glsl */ `
	{
		${KEY}
		float back = max( - dot( geometryViewDir, L ), 0.0 );
		float wrap = max( ( dot( geometryNormal, L ) + 0.6 ) / 1.6, 0.0 );
		reflectedLight.directDiffuse += skSssAmt * SK_ICE_GLOW * ( uSk[7].rgb * RECIPROCAL_PI * mix( 0.35, 1.0, shade ) * ( back * back * 1.2 + wrap * 0.3 ) + uSk[6].rgb * 0.4 );
	}
    `,
  },
  foliage: {
    // Light and dark clumps instead of a texture: the leaves already come from the world's atlas.
    vertexMain: /* glsl */ `
	{
		vec3 root = modelMatrix[ 3 ].xyz;
		#ifdef USE_INSTANCING
			root = instanceMatrix[ 3 ].xyz;
		#endif
		float skPhase = fract( dot( root.xz, vec2( 0.137, 0.291 ) ) ) * 6.283;
		float clump = 0.5 + 0.28 * sin( dot( vObjPos, vec3( 3.1, 2.3, 2.7 ) ) + skPhase ) + 0.22 * sin( dot( vObjPos, vec3( -5.3, 4.1, 4.7 ) ) + skPhase * 2.0 );
		vTint.rgb *= mix( vec3( 1.0 ), mix( vec3( 0.62, 0.74, 0.66 ), vec3( 1.32, 1.2, 0.95 ), clump ), skNoiseAmt );
	}
    `,
    surface: 'diffuseColor.rgb *= skTint;\n\tskRough = 0.8;',
    lighting: TRANSMISSION('1.0'),
  },
  cloth: {
    surface: /* glsl */ `
	vec4 t = skTex( ${tile('cloth')}, skFlat( vObjPos ) * 1.6 );
	diffuseColor.rgb *= skTint * mix( 1.0, 0.68 + t.a * 0.64, skNoiseAmt );
	skRough = 0.85;
    `,
    lighting: TRANSMISSION('1.35'),
  },
};
