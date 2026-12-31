/**
 * The cheap way to light and fog a pixel, used by every lit material on the low tier.
 *
 * three's standard material costs three texture fetches before a surface has done
 * anything (two in the environment cube, one in a table) and a good deal of maths.
 * Here the light of the sky is a formula with three colours worked out once per frame,
 * the highlight is a short approximation, haze is worked out per vertex, and the shadow
 * is one hardware-filtered lookup. Materials of other modules get this without knowing:
 * these replace three's shader chunks while the low tier is on.
 */
import * as THREE from 'three';
import { FOG_FUNCTIONS_GLSL, GLOBALS_GLSL } from './glsl';

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	${GLOBALS_GLSL}
	${FOG_FUNCTIONS_GLSL}
	// haze colour times its share, and what is left of the surface
	varying vec4 vHaze;
#endif
`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
	{
		vec3 fogRay = mvPosition.xyz * mat3( viewMatrix );
		#ifdef FOG_EXP2
			float fogFactor = 1.0 - exp( - fogDensity * fogDensity * mvPosition.z * mvPosition.z );
		#else
			float fogT = max( - mvPosition.z - fogNear, 0.0 ) / max( fogFar - fogNear, 1.0 );
			float fogFactor = 1.0 - exp( - fogT * ( 0.6 + 2.6 * fogT ) );
		#endif
		float fogDist = length( fogRay );
		float fogRise = fogRay.y * uSk[4].y;
		float fogColumn = abs( fogRise ) > 1e-3 ? ( 1.0 - exp( - clamp( fogRise, -8.0, 30.0 ) ) ) / fogRise : 1.0;
		float fogStart = exp( - clamp( ( cameraPosition.y - uSk[4].x ) * uSk[4].y, -3.0, 20.0 ) );
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * exp( - uSk[3].w * fogStart * fogColumn * fogDist * fogDist / ( fogDist + 14.0 ) );
		fogFactor = clamp( fogFactor, 0.0, 1.0 );
		vHaze = vec4( skFogColor( fogColor, fogRay / max( fogDist, 1e-3 ) ) * fogFactor, 1.0 - fogFactor );
	}
#endif
`;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying vec4 vHaze;
	${GLOBALS_GLSL}
#endif
`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	gl_FragColor.rgb = gl_FragColor.rgb * vHaze.a + vHaze.rgb;
#endif
`;

/** Replaces the whole physical model. The diffuse line is spelled like three's: the player's skin shader looks for it. */
const PHYSICAL_PARS = /* glsl */ `
struct PhysicalMaterial {
	vec3 diffuseColor;
	vec3 diffuseContribution;
	vec3 specularColor;
	vec3 specularColorBlended;
	float roughness;
	float metalness;
	float specularF90;
};
void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	vec3 halfDir = normalize( directLight.direction + geometryViewDir );
	float dotNH = saturate( dot( geometryNormal, halfDir ) );
	float dotVH = saturate( dot( geometryViewDir, halfDir ) );
	float a = material.roughness * material.roughness;
	float a2 = a * a;
	float d = dotNH * dotNH * ( a2 - 1.0 ) + 1.00001;
	// One division for the distribution, the masking and the fresnel together.
	float lobe = a2 * RECIPROCAL_PI / ( d * d * max( 0.1, dotVH * dotVH ) * ( material.roughness * 4.0 + 2.0 ) );
	reflectedLight.directSpecular += irradiance * material.specularColorBlended * lobe;
	const float F = 0.04;
	vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution );
	reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
}
#define RE_Direct RE_Direct_Physical
`;

const PHYSICAL_MATERIAL = /* glsl */ `
PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.diffuseContribution = diffuseColor.rgb * ( 1.0 - metalnessFactor );
material.metalness = metalnessFactor;
material.roughness = clamp( roughnessFactor, 0.06, 1.0 );
material.specularColor = vec3( 0.04 );
material.specularColorBlended = mix( vec3( 0.04 ), diffuseColor.rgb, metalnessFactor );
material.specularF90 = 1.0;
`;

/** Runs after the lights: light from the sky and the ground, then what the surface mirrors. */
const LIGHTS_MAPS = /* glsl */ `
	vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#if NUM_HEMI_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
		}
		#pragma unroll_loop_end
	#endif
	vec3 radiance = vec3( 0.0 );
	#ifdef USE_FOG
	{
		vec3 skUpward = viewMatrix[ 1 ].xyz;
		// Average light, more from above than from below, and most from around the sun.
		vec3 skAround = uSk[10].rgb + uSk[11].rgb * dot( geometryNormal, skUpward );
		#if NUM_DIR_LIGHTS > 0
			skAround += uSk[12].rgb * dot( geometryNormal, directionalLights[ 0 ].direction );
		#endif
		irradiance += PI * max( skAround, vec3( 0.0 ) );
		#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
			radiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		#else
			float skHigh = dot( reflect( - geometryViewDir, geometryNormal ), skUpward );
			float skBlur = 0.06 + material.roughness * 0.9;
			radiance = mix( uSk[10].rgb - uSk[11].rgb, mix( fogColor, uSk[10].rgb + uSk[11].rgb, clamp( skHigh * 1.6, 0.0, 1.0 ) ), smoothstep( - skBlur, skBlur, skHigh ) );
		#endif
	}
	#endif
`;

const LIGHTS_END = /* glsl */ `
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );
	{
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		// Karis' fit of the table three looks this up in.
		vec4 r = material.roughness * vec4( -1.0, -0.0275, -0.572, 0.022 ) + vec4( 1.0, 0.0425, 1.04, -0.04 );
		float a004 = min( r.x * r.x, exp2( -9.28 * dotNV ) ) * r.x + r.y;
		vec2 ab = vec2( -1.04, 1.04 ) * a004 + r.zw;
		reflectedLight.indirectSpecular += radiance * ( material.specularColorBlended * ab.x + ab.y );
		#if defined( USE_FOG ) && ! defined( SK_SURFACE )
			// A thin cold rim at night, so a dark animal reads as a shape and not as a hole.
			if ( uSk[7].w > 0.01 ) {
				float skEdge = 1.0 - dotNV;
				reflectedLight.indirectSpecular += uSk[7].w * uSk[6].w * clamp( dot( viewMatrix[ 1 ].xyz, geometryNormal ) * 0.5 + 0.6, 0.0, 1.0 )
					* ( skEdge * skEdge * skEdge * vec3( 0.12, 0.185, 0.3 ) + vec3( 0.008, 0.013, 0.021 ) );
			}
		#endif
	}
	#ifdef USE_FOG
		// Campfire, then the nearest lamp or flare: positions are in view space on this tier.
		if ( uSk[8].w > 0.0 ) {
			vec3 skTo = uSk[8].xyz + vViewPosition;
			float skFar = dot( skTo, skTo );
			float skFall = max( 1.0 - skFar / 220.0, 0.0 );
			float skFacing = dot( skTo, geometryNormal ) * inversesqrt( skFar + 1e-4 );
			reflectedLight.directDiffuse += material.diffuseColor * vec3( 1.0, 0.42, 0.12 )
				* ( uSk[8].w * uSk[6].w * clamp( skFacing * 0.8 + 0.2, 0.0, 1.0 ) * skFall * skFall / ( skFar + 0.8 ) );
		}
		if ( uSk[9].w > 0.0 ) {
			vec3 skTo = uSk[9].xyz + vViewPosition;
			float skFar = dot( skTo, skTo );
			float skFall = max( 1.0 - skFar * uSk[9].w, 0.0 );
			float skFacing = dot( skTo, geometryNormal ) * inversesqrt( skFar + 1e-4 );
			reflectedLight.directDiffuse += material.diffuseColor * uSk[13].rgb * ( clamp( skFacing * 0.9 + 0.1, 0.0, 1.0 ) * skFall * skFall / ( skFar + 0.25 ) );
		}
	#endif
`;

const between = (source: string, from: string, to: string): [number, number] => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + 1);
  return start < 0 || end < 0 ? [-1, -1] : [start, end];
};

/** three's light loops without its table lookup, and without the indirect part, which `LIGHTS_MAPS` replaces. */
export function liteLights(source: string): string | null {
  const [table, afterTable] = between(source, '#ifdef STANDARD', 'IncidentLight directLight;');
  const indirect = source.indexOf('#if defined( RE_IndirectDiffuse )');
  if (table < 0 || indirect < afterTable) return null;
  return source.slice(0, table) + source.slice(afterTable, indirect);
}

/** The chunks to put in place for the low tier, or null when this version of three looks different. */
export function liteChunks(shadow: string): Record<string, string> | null {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const lights = liteLights(chunks.lights_fragment_begin);
  if (!lights) return null;
  return {
    fog_pars_vertex: FOG_PARS_VERTEX,
    fog_vertex: FOG_VERTEX,
    fog_pars_fragment: FOG_PARS_FRAGMENT,
    fog_fragment: FOG_FRAGMENT,
    shadowmap_pars_fragment: shadow,
    lights_physical_pars_fragment: PHYSICAL_PARS,
    lights_physical_fragment: PHYSICAL_MATERIAL,
    lights_fragment_begin: lights,
    lights_fragment_maps: LIGHTS_MAPS,
    lights_fragment_end: LIGHTS_END,
  };
}
