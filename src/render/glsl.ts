/** Shader text used by several programs. */

export const GLOBALS_GLSL = /* glsl */ `
#ifndef SK_GLOBALS
#define SK_GLOBALS
uniform vec4 uSk[14];
#define skNormalAmt uSk[0].x
#define skRoughAmt uSk[0].y
#define skAoAmt uSk[0].z
#define skSssAmt uSk[0].w
#define skNoiseAmt uSk[1].x
#define skTime uSk[1].z
#endif
`;

/** Shared by the fog chunk and the sky so the horizon has no visible join. */
export const FOG_FUNCTIONS_GLSL = /* glsl */ `
#ifndef SK_FOG_FUNCTIONS
#define SK_FOG_FUNCTIONS
vec3 skFogColor( vec3 base, vec3 ray ) {
	float toSun = max( dot( ray, uSk[2].xyz ), 0.0 );
	float wide = toSun * toSun;
	float tight = wide * wide;
	tight *= tight;
	vec3 glow = uSk[3].rgb * uSk[2].w * ( wide * 0.045 + tight * 0.17 );
	#ifdef SK_UNSCALED
		// Shaders that work in full range and scale their output themselves.
		glow /= max( uSk[6].w, 0.01 );
	#endif
	return base + glow;
}
#endif
`;
