/**
 * The post chain: at most one small auxiliary pass (light shafts, sunbeams marched
 * through the shadow map and, on high, ambient occlusion), a small glow chain, and
 * one composite to the canvas that does motion blur, screen moods, exposure, tone
 * mapping, grade, vignette, grain and the sRGB encode together.
 */
import * as THREE from 'three';
import { detailIndex } from './detailTextures';
import type { EnvironmentModel } from './environment';
import type { TierConfig } from './tiers';

const FULLSCREEN_VERTEX = 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

const AUX_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform highp sampler2D tDepth;
// sun position on screen, strength, aspect
uniform vec4 uSunScreen;
uniform vec2 uTexel;
// near, far, tan half fov x, tan half fov y
uniform vec4 uView;
uniform float uAo;
#if BEAM_STEPS > 0
	uniform highp sampler2DShadow tShadow;
	uniform mat4 uShadowNear;
	uniform mat4 uShadowFar;
	// strength, height-fog base, falloff, reach
	uniform vec4 uBeam;
	uniform vec3 uSunDir;
	uniform mat4 uViewToWorld;
	#ifdef BEAM_ATLAS
		// Two cascades side by side: the near one where it reaches, else the far one.
		float lit( vec3 w ) {
			vec3 c = ( uShadowNear * vec4( w, 1.0 ) ).xyz;
			if ( c.x < 0.002 || c.x > 0.498 || c.y < 0.002 || c.y > 0.998 ) c = ( uShadowFar * vec4( w, 1.0 ) ).xyz;
			if ( c.y < 0.0 || c.y > 1.0 || c.x > 1.0 || c.x < 0.0 || c.z > 1.0 ) return 1.0;
			return texture( tShadow, vec3( c.xy, c.z - 0.0006 ) );
		}
	#else
		float lit( vec3 w ) {
			vec3 c = ( uShadowNear * vec4( w, 1.0 ) ).xyz;
			if ( c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0 ) return 1.0;
			return texture( tShadow, vec3( c.xy, c.z - 0.0006 ) );
		}
	#endif
#endif
float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
float viewDepth( vec2 uv ) {
	float z = textureLod( tDepth, uv, 0.0 ).r;
	return uView.x * uView.y / ( uView.y - z * ( uView.y - uView.x ) );
}
vec3 viewPosition( vec2 uv, float d ) { return vec3( ( uv * 2.0 - 1.0 ) * uView.zw * d, - d ); }
void main() {
	float noise = ign( gl_FragCoord.xy );
	float shaft = 0.0;
	if ( uSunScreen.z > 0.001 ) {
		// March from the pixel towards the sun; open sky along the way lights the air.
		vec2 step_ = ( uSunScreen.xy - vUv ) / float( SHAFT_TAPS ) * 0.92;
		vec2 uv = vUv + step_ * noise;
		float weight = 1.0;
		float total = 0.0;
		for ( int i = 0; i < SHAFT_TAPS; i ++ ) {
			float d = viewDepth( clamp( uv, 0.001, 0.999 ) );
			float open = smoothstep( 90.0, 700.0, d );
			vec2 fromSun = ( uv - uSunScreen.xy ) * vec2( uSunScreen.w, 1.0 );
			open *= exp( - dot( fromSun, fromSun ) * 5.0 );
			shaft += open * weight;
			total += weight;
			weight *= 0.965;
			uv += step_;
		}
		shaft = shaft / total;
		// Steepen the falloff so single beams stand out instead of a uniform veil.
		shaft = shaft * sqrt( shaft ) * 1.25 * uSunScreen.z;
	}
	float beam = 0.0;
	#if BEAM_STEPS > 0
	if ( uBeam.x > 0.001 ) {
		float d = min( viewDepth( vUv ), uBeam.w );
		vec3 end = viewPosition( vUv, d );
		vec3 eye = uViewToWorld[ 3 ].xyz;
		vec3 ray = mat3( uViewToWorld ) * end;
		float span = length( ray );
		float sum = 0.0;
		float seen = 0.0;
		for ( int i = 0; i < BEAM_STEPS; i ++ ) {
			// Closer steps near the eye, where beams are widest on screen.
			float t = ( float( i ) + noise ) / float( BEAM_STEPS );
			t = t * ( 0.45 + 0.55 * t );
			vec3 w = eye + ray * t;
			float dens = exp( - clamp( ( w.y - uBeam.y ) * uBeam.z, -1.0, 6.0 ) ) * ( 0.45 + 1.1 * t );
			sum += lit( w ) * dens;
			seen += dens;
		}
		float open = sum / max( seen, 1e-3 );
		// Forward scattering: haze glows towards the sun and hardly at all away from it.
		float mu = dot( ray / max( span, 1e-3 ), uSunDir );
		float phase = 0.2 + 0.32 / pow( 1.5 - 1.1 * mu, 1.5 );
		// Only what stands out from the average counts; the even part is ordinary fog.
		beam = smoothstep( 0.12, 1.0, open ) * open * phase * ( 1.0 - exp( - span * 0.045 ) ) * uBeam.x;
	}
	#endif
	float ao = 1.0;
	#ifdef USE_SSAO
	if ( uAo > 0.5 ) {
		float d = viewDepth( vUv );
		if ( d < 70.0 ) {
			vec3 p = viewPosition( vUv, d );
			// Normal from the closer neighbour on each axis, so edges stay clean.
			vec3 px = viewPosition( vUv + vec2( uTexel.x, 0.0 ), viewDepth( vUv + vec2( uTexel.x, 0.0 ) ) ) - p;
			vec3 nx = p - viewPosition( vUv - vec2( uTexel.x, 0.0 ), viewDepth( vUv - vec2( uTexel.x, 0.0 ) ) );
			vec3 py = viewPosition( vUv + vec2( 0.0, uTexel.y ), viewDepth( vUv + vec2( 0.0, uTexel.y ) ) ) - p;
			vec3 ny = p - viewPosition( vUv - vec2( 0.0, uTexel.y ), viewDepth( vUv - vec2( 0.0, uTexel.y ) ) );
			vec3 tx = abs( px.z ) < abs( nx.z ) ? px : nx;
			vec3 ty = abs( py.z ) < abs( ny.z ) ? py : ny;
			// A blade of grass or a twig: nothing next to it belongs to the same surface, so there is
			// no plane to measure from. Guessing one is what put dark specks at the base of the grass.
			float loose = max( min( abs( px.z ), abs( nx.z ) ), min( abs( py.z ), abs( ny.z ) ) );
			float solid = 1.0 - smoothstep( 0.05, 0.16, loose / ( 0.4 + d * 0.06 ) );
			vec3 n = normalize( cross( tx, ty ) );
			float radius = 0.75;
			vec2 reach = radius / ( uView.zw * d ) * 0.5;
			reach *= min( 1.0, 0.16 / max( reach.y, 1e-4 ) );
			float sum = 0.0;
			float angle = noise * 6.2831853;
			for ( int i = 0; i < 9; i ++ ) {
				float r = ( float( i ) + 0.5 ) / 9.0;
				float a = angle + float( i ) * 2.39996;
				vec2 suv = clamp( vUv + vec2( cos( a ), sin( a ) ) * r * reach, 0.001, 0.999 );
				vec3 v = viewPosition( suv, viewDepth( suv ) ) - p;
				float len2 = dot( v, v );
				sum += max( dot( v, n ) - 0.02 - d * 0.0012, 0.0 ) / ( len2 + 0.02 ) * ( 1.0 - smoothstep( radius, radius * 2.0, sqrt( len2 ) ) );
			}
			// Floored: thin grass blades otherwise punch near-black specks into the ground.
			ao = mix( 1.0, clamp( 1.0 - sum * 0.19, 0.5, 1.0 ), solid * ( 1.0 - smoothstep( 35.0, 70.0, d ) ) );
		}
	}
	#endif
	gl_FragColor = vec4( shaft, ao, sqrt( clamp( beam, 0.0, 1.0 ) ), 1.0 );
}
`;

/** Glow: brightest parts at a quarter, blurred down to a sixteenth and back up. */
const GLOW_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tFrom;
uniform sampler2D tAdd;
uniform vec2 uStep;
// threshold (0 = plain blur), scale to scene light, weight of tAdd
uniform vec3 uGlow;
void main() {
	vec3 c = vec3( 0.0 );
	float w = 0.0;
	for ( int i = 0; i < 5; i ++ ) {
		vec2 o = i == 4 ? vec2( 0.0 ) : vec2( float( i & 1 ) * 2.0 - 1.0, float( i >> 1 ) * 2.0 - 1.0 );
		vec3 t = texture2D( tFrom, vUv + o * uStep ).rgb;
		float k = i == 4 ? 2.0 : 1.0;
		if ( uGlow.x > 0.0 ) {
			t = min( t * uGlow.y, vec3( 40.0 ) );
			float peak = max( t.r, max( t.g, t.b ) );
			t *= max( peak - uGlow.x, 0.0 ) / max( peak, 1e-3 );
			// Weighted against single bright pixels, which would flicker.
			k /= 1.0 + max( t.r, max( t.g, t.b ) );
		}
		c += t * k;
		w += k;
	}
	c /= w;
	if ( uGlow.z > 0.0 ) c = c + texture2D( tAdd, vUv ).rgb * uGlow.z;
	gl_FragColor = vec4( c, 1.0 );
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform float uInverseScale;
uniform float uExposure;
uniform float uTime;
uniform float uGrade;
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform vec3 uSharp; // size of a drawn pixel, strength
uniform vec2 uLook; // saturation, contrast
uniform vec2 uCurve; // low tier: contrast and encoding as one power, and its factor
#ifdef USE_AUX
	uniform sampler2D tAux;
	uniform vec2 uAuxTexel;
	uniform vec3 uShaftColor;
	uniform vec3 uAuxOn; // shafts, occlusion, beams
#endif
#ifdef USE_GLOW
	uniform sampler2D tGlow;
	uniform float uGlowAmount;
#endif
// low health, cold, slow motion, danger
uniform vec4 uMood;
uniform float uPulse;
uniform highp sampler2DArray tDetail;
#if BLUR_TAPS > 0
	// hot air: screen position, height on screen, strength
	uniform vec4 uHeat;
	uniform float uBlur;
	uniform float uAspect;
#endif
float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
// Filmic curve (ACES fit by K. Narkowicz), applied per channel.
vec3 filmic( vec3 x ) { return clamp( x * ( 2.51 * x + 0.03 ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 ); }
vec3 encode( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, 0.0 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
/** Brightness about as the eye gets it after tone mapping, 0..1. */
float seen( vec3 c ) { float l = dot( c, vec3( 0.25, 0.65, 0.1 ) ) * uInverseScale * uExposure; return l / ( 1.0 + l ); }
/**
 * Contrast-adaptive sharpening while the picture is enlarged: undoes the softness of the
 * linear filter where contrast is low, and holds back at edges that are sharp already, so
 * nothing rings. Works on brightness only: four extra lookups.
 */
vec3 crisp( vec3 c, vec2 uv ) {
	float m = seen( c );
	vec4 n = vec4( seen( texture2D( tScene, uv + vec2( uSharp.x, 0.0 ) ).rgb ), seen( texture2D( tScene, uv - vec2( uSharp.x, 0.0 ) ).rgb ),
		seen( texture2D( tScene, uv + vec2( 0.0, uSharp.y ) ).rgb ), seen( texture2D( tScene, uv - vec2( 0.0, uSharp.y ) ).rgb ) );
	float low = min( m, min( min( n.x, n.y ), min( n.z, n.w ) ) );
	float high = max( m, max( max( n.x, n.y ), max( n.z, n.w ) ) );
	float w = - uSharp.z * sqrt( clamp( min( low, 1.0 - high ) / max( high, 1e-3 ), 0.0, 1.0 ) );
	float better = clamp( ( m + w * dot( n, vec4( 1.0 ) ) ) / ( 1.0 + 4.0 * w ), low * 0.9, min( high * 1.06, 0.99 ) );
	return c * ( better * ( 1.0 - m ) / max( m * ( 1.0 - better ), 1e-4 ) );
}
void main() {
	vec3 color;
	vec2 uv = vUv;
	vec2 edgeAt = ( vUv - 0.5 ) * 2.0;
	float rim = dot( edgeAt * edgeAt, edgeAt * edgeAt ); // squarish: 0 centre, 1 edge middle, 2 corner
	#if BLUR_TAPS > 0
		if ( uHeat.w > 0.001 ) {
			vec2 q = ( vUv - uHeat.xy ) * vec2( uAspect, 1.0 ) / uHeat.z;
			float hot = exp( - q.x * q.x * 5.0 ) * smoothstep( -0.05, 0.35, q.y ) * ( 1.0 - smoothstep( 0.7, 1.7, q.y ) ) * uHeat.w;
			if ( hot > 0.01 ) {
				vec2 wave = texture( tDetail, vec3( q * vec2( 0.55, 0.3 ) - vec2( 0.0, uTime * 0.42 ), WATER_LAYER ) ).rg - 0.5;
				uv += wave * hot * uHeat.z * 0.05;
			}
		}
		vec2 out_ = ( vUv - vec2( 0.5, 0.47 ) ) * vec2( uAspect, 1.0 );
		// Sharp centre: the hero and whatever is ahead stay readable.
		float edge = smoothstep( 0.42, 1.05, length( out_ ) ) * uBlur;
		if ( edge > 0.004 ) {
			vec2 dir = ( vUv - vec2( 0.5, 0.47 ) ) * edge * 0.16;
			float offset = ign( gl_FragCoord.xy );
			color = vec3( 0.0 );
			for ( int i = 0; i < BLUR_TAPS; i ++ ) {
				float t = ( float( i ) + offset ) / float( BLUR_TAPS );
				color += min( texture2D( tScene, vUv - dir * t ).rgb, vec3( 24.0 ) );
			}
			color /= float( BLUR_TAPS );
		} else color = crisp( texture2D( tScene, uv ).rgb, uv );
		if ( uMood.z > 0.01 ) {
			// Slow motion: the edges soften and the colours part a little.
			float part = min( rim, 1.4 ) * uMood.z;
			vec2 aside = ( vUv - 0.5 ) * part * 0.012;
			float r = texture2D( tScene, uv + aside ).r;
			float b = texture2D( tScene, uv - aside ).b;
			vec2 soft = vec2( 0.0035 / uAspect, 0.0035 ) * part;
			vec3 wide = ( texture2D( tScene, uv + soft ).rgb + texture2D( tScene, uv - soft ).rgb
				+ texture2D( tScene, uv + vec2( soft.x, - soft.y ) ).rgb + texture2D( tScene, uv - vec2( soft.x, - soft.y ) ).rgb ) * 0.25;
			color = mix( vec3( r, color.g, b ), wide, clamp( part * 0.6, 0.0, 0.6 ) );
		}
	#else
		color = crisp( texture2D( tScene, vUv ).rgb, vUv );
	#endif
	color *= uInverseScale;
	#ifdef USE_AUX
		vec3 aux = ( texture2D( tAux, vUv + uAuxTexel * vec2( 1.0, 0.33 ) ).rgb + texture2D( tAux, vUv + uAuxTexel * vec2( -0.33, 1.0 ) ).rgb
			+ texture2D( tAux, vUv + uAuxTexel * vec2( -1.0, -0.33 ) ).rgb + texture2D( tAux, vUv + uAuxTexel * vec2( 0.33, -1.0 ) ).rgb ) * 0.25;
		// Occlusion belongs to indirect light: spare what the sun hits.
		float bright = clamp( dot( color, vec3( 0.25 ) ) - 0.35, 0.0, 1.0 );
		color *= mix( 1.0, aux.g, uAuxOn.y * ( 1.0 - bright * 0.8 ) );
		// Beams replace part of what lies behind them instead of only adding: haze, not a light leak.
		float beam = aux.b * aux.b * uAuxOn.z;
		color = color * ( 1.0 - beam * 0.35 ) + uShaftColor * ( aux.r * uAuxOn.x + beam * 1.7 );
	#endif
	#ifdef USE_GLOW
		color += texture2D( tGlow, uv ).rgb * uGlowAmount;
	#endif
	color *= uExposure;
	if ( uGrade > 0.5 ) {
		// Bright light bleaches: without this a per-channel curve turns sunlit grass neon.
		float strong = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
		color = mix( color, vec3( strong ), 0.34 * strong / ( strong + 1.1 ) );
		color = filmic( color * 0.82 );
		#ifdef SK_LITE
			// Contrast and encoding are both powers: one instead of two, and one for the gamma.
			color = pow( max( color * uGain + uLift * ( 1.0 - color ), 0.0 ), 1.0 / uGamma );
			float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
			color = max( mix( vec3( luma ), color, uLook.x ), 0.0 );
			vec2 v = ( vUv - 0.5 ) * vec2( 1.12, 1.0 );
			color *= uCurve.y * ( 1.0 - smoothstep( 0.2, 0.95, dot( v, v ) * 2.0 ) * 0.32 );
			// 1.055 x^(1/2.4) - 0.055 without its straight foot, which only shows below 1/255.
			color = clamp( 1.055 * pow( color, vec3( uCurve.x ) ) - 0.055, 0.0, 1.0 );
			color += ( ign( gl_FragCoord.xy + fract( uTime * 7.13 ) * 61.7 ) - 0.5 ) * 0.02;
		#else
		color = pow( max( color * uGain + uLift * ( 1.0 - color ), 0.0 ), 1.0 / uGamma );
		float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
		color = max( mix( vec3( luma ), color, uLook.x ), 0.0 );
		// Contrast as a power around mid grey: shadows deepen without clipping.
		color = 0.18 * pow( color / 0.18, vec3( uLook.y ) );
		vec2 v = ( vUv - 0.5 ) * vec2( 1.12, 1.0 );
		color *= 1.0 - smoothstep( 0.2, 0.95, dot( v, v ) * 2.0 ) * 0.32;
		color = encode( clamp( color, 0.0, 1.0 ) );
		float grain = fract( sin( dot( gl_FragCoord.xy + fract( uTime * 7.13 ) * 61.7, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
		color += grain * 0.022 * ( 1.0 - luma * 0.6 );
		#endif
	} else {
		// Plain Reinhard with a white point; no look.
		color = color * ( 1.0 + color / 9.0 ) / ( 1.0 + color );
		color = encode( clamp( color, 0.0, 1.0 ) );
	}
	if ( uMood.x + uMood.y + uMood.z + uMood.w > 0.004 ) {
		// On the finished picture, so a mood looks the same at noon and at midnight.
		float grey = dot( color, vec3( 0.3, 0.6, 0.1 ) );
		color = mix( color, vec3( grey ), uMood.z * 0.38 + uMood.x * 0.22 + uMood.y * 0.12 );
		color *= 1.0 - smoothstep( 0.12, 1.5, rim ) * 0.72 * uMood.w;
		float blood = smoothstep( 0.3 - 0.12 * uPulse, 1.9, rim ) * uMood.x * ( 0.62 + 0.38 * uPulse );
		color = mix( color, vec3( 0.36, 0.015, 0.01 ) * ( 0.35 + grey ), clamp( blood * 1.6, 0.0, 0.9 ) );
		if ( uMood.y > 0.004 ) {
			// Frost grows inwards along the crystals of a scratched ice picture.
			vec2 at = ( vUv - 0.5 ) * vec2( 1.9, 1.0 );
			vec4 ice = texture( tDetail, vec3( at * 1.25, ICE_LAYER ) );
			float feather = texture( tDetail, vec3( at * 3.7 + ice.rg * 0.25, CLOUD_LAYER ) ).a;
			float frost = smoothstep( 1.75 - uMood.y * 1.45, 2.05 - uMood.y * 0.75, rim + ( feather - 0.5 ) * 0.75 + ( ice.a - 0.5 ) * 0.4 );
			float crystal = 0.62 + 0.38 * feather + ( ice.r - 0.5 ) * 0.5;
			color = mix( color, vec3( 0.74, 0.86, 0.95 ) * crystal * ( 0.35 + 0.65 * smoothstep( 0.0, 0.5, grey + 0.15 ) ), frost * 0.72 );
		}
	}
	gl_FragColor = vec4( color, 1.0 );
}
`;

/** Quarter, eighth, sixteenth, and the eighth again on the way up. */
const GLOW_PARTS = [4, 8, 16, 8] as const;

export interface PostSettings {
  shafts: boolean;
  occlusion: boolean;
  blur: number;
  grade: boolean;
  bloom: boolean;
  /** Factor applied to scene light when the target is 8 bit. */
  scale: number;
  /** Low health, cold, slow motion, danger; 0..1 each. */
  mood: THREE.Vector4;
  /** 0..1 heartbeat. */
  pulse: number;
  /** Nearest campfire: position in the world and strength 0..1. */
  heat: { at: THREE.Vector3; strength: number };
  /** Shadow map to march through, or null. */
  beams: BeamSource | null;
}

export interface BeamSource {
  map: THREE.Texture;
  near: THREE.Matrix4;
  far: THREE.Matrix4;
}

export class PostChain {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly triangle: THREE.Mesh;
  private composite: THREE.ShaderMaterial | null = null;
  private aux: THREE.ShaderMaterial | null = null;
  target: THREE.WebGLRenderTarget | null = null;
  private auxTarget: THREE.WebGLRenderTarget | null = null;
  private readonly output = new THREE.Vector2();
  private samples = 0;
  private readonly sun = new THREE.Vector3();
  private time = 0;
  private config: TierConfig | null = null;
  private glow: THREE.ShaderMaterial | null = null;
  private readonly glowTargets: THREE.WebGLRenderTarget[] = [];

  constructor(
    private readonly type: THREE.TextureDataType,
    private readonly detail: THREE.IUniform<THREE.DataArrayTexture>,
    /** Can the browser draw into packed 11-11-10 bit floats? */
    private readonly compact = false,
  ) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.triangle = new THREE.Mesh(geometry);
    this.triangle.frustumCulled = false;
    this.scene.add(this.triangle);
    this.scene.matrixWorldAutoUpdate = false;
  }

  configure(config: TierConfig): void {
    if (this.config === config) return;
    this.disposeTierResources();
    this.config = config;
    this.samples = config.samples;
    const useAux = config.auxScale > 0;
    const common = { vertexShader: FULLSCREEN_VERTEX, depthTest: false, depthWrite: false, fog: false, toneMapped: false, blending: THREE.NoBlending };
    this.composite = new THREE.ShaderMaterial({
      ...common,
      name: 'render.composite',
      defines: {
        BLUR_TAPS: config.blurTaps,
        WATER_LAYER: `${detailIndex('water')}.0`,
        ICE_LAYER: `${detailIndex('ice')}.0`,
        CLOUD_LAYER: `${detailIndex('cloud')}.0`,
        ...(useAux ? { USE_AUX: 1 } : {}),
        ...(config.bloom ? { USE_GLOW: 1 } : {}),
        ...(config.surfaces === 'lite' ? { SK_LITE: 1 } : {}),
      },
      uniforms: {
        tScene: { value: null },
        tAux: { value: null },
        uInverseScale: { value: 1 },
        uExposure: { value: 1 },
        uTime: { value: 0 },
        uGrade: { value: 1 },
        uLift: { value: new THREE.Vector3() },
        uGamma: { value: new THREE.Vector3(1, 1, 1) },
        uGain: { value: new THREE.Vector3(1, 1, 1) },
        uSharp: { value: new THREE.Vector3() },
        uLook: { value: new THREE.Vector2(1, 1) },
        uCurve: { value: new THREE.Vector2(1 / 2.4, 1) },
        uAuxTexel: { value: new THREE.Vector2() },
        uShaftColor: { value: new THREE.Color() },
        uAuxOn: { value: new THREE.Vector3() },
        tGlow: { value: null },
        uGlowAmount: { value: 0 },
        uMood: { value: new THREE.Vector4(0, 0, 0, 0) },
        uPulse: { value: 0 },
        tDetail: this.detail,
        uHeat: { value: new THREE.Vector4(0, 0, 1, 0) },
        uBlur: { value: 0 },
        uAspect: { value: 1 },
      },
      fragmentShader: COMPOSITE_FRAGMENT,
    });
    if (useAux) {
      this.aux = new THREE.ShaderMaterial({
        ...common,
        name: 'render.aux',
        defines: {
          SHAFT_TAPS: config.shaftTaps,
          BEAM_STEPS: config.beamSteps,
          ...(config.shadow.cascades === 2 ? { BEAM_ATLAS: 1 } : {}),
          ...(config.screenSpaceAO ? { USE_SSAO: 1 } : {}),
        },
        uniforms: {
          tDepth: { value: null },
          uSunScreen: { value: new THREE.Vector4() },
          uTexel: { value: new THREE.Vector2() },
          uView: { value: new THREE.Vector4() },
          uAo: { value: 0 },
          tShadow: { value: null },
          uShadowNear: { value: new THREE.Matrix4() },
          uShadowFar: { value: new THREE.Matrix4() },
          uBeam: { value: new THREE.Vector4(0, 0, 0, 0) },
          uSunDir: { value: new THREE.Vector3() },
          uViewToWorld: { value: new THREE.Matrix4() },
        },
        fragmentShader: AUX_FRAGMENT,
      });
    }
    if (config.bloom) {
      this.glow = new THREE.ShaderMaterial({
        ...common,
        name: 'render.glow',
        uniforms: { tFrom: { value: null }, tAdd: { value: null }, uStep: { value: new THREE.Vector2() }, uGlow: { value: new THREE.Vector3() } },
        fragmentShader: GLOW_FRAGMENT,
      });
    }
  }

  /** Smoothed edges cost memory traffic: fewer samples when the device cannot afford them. */
  setSamples(samples: number): void {
    if (this.samples === samples) return;
    this.samples = samples;
    if (!this.target) return;
    this.target.samples = samples;
    this.target.dispose();
  }

  resize(width: number, height: number): void {
    const config = this.config;
    if (!config) return;
    if (!this.target) {
      const eightBit = this.type === THREE.UnsignedByteType;
      // The low tier's target takes four bytes a pixel instead of eight: a phone's memory is its bottleneck.
      const compact = this.compact && config.surfaces === 'lite';
      this.target = new THREE.WebGLRenderTarget(width, height, {
        type: compact ? THREE.UnsignedInt101111Type : this.type,
        format: compact ? THREE.RGBFormat : THREE.RGBAFormat,
        samples: this.samples,
        colorSpace: eightBit ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.target.texture.name = 'render.scene';
      if (config.auxScale > 0) {
        const depth = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
        depth.minFilter = depth.magFilter = THREE.NearestFilter;
        depth.name = 'render.depth';
        this.target.depthTexture = depth;
      } else this.target.resolveDepthBuffer = false;
    } else if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);
    if (config.auxScale > 0) {
      const w = Math.max(1, Math.round(width * config.auxScale));
      const h = Math.max(1, Math.round(height * config.auxScale));
      if (!this.auxTarget) {
        this.auxTarget = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, type: THREE.UnsignedByteType });
        this.auxTarget.texture.name = 'render.aux';
      } else this.auxTarget.setSize(w, h);
    }
    if (config.bloom) {
      GLOW_PARTS.forEach((part, i) => {
        const w = Math.max(1, Math.round(width / part));
        const h = Math.max(1, Math.round(height / part));
        if (this.glowTargets[i]) this.glowTargets[i].setSize(w, h);
        else {
          this.glowTargets[i] = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, type: this.type });
          this.glowTargets[i].texture.name = `render.glow${i}`;
        }
      });
    }
  }

  /** Runs the passes; the scene has already been drawn into `target`. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, env: EnvironmentModel, light: THREE.Vector3, settings: PostSettings, dt: number): void {
    const { composite, aux, target, auxTarget, sun } = this;
    if (!composite || !target) return;
    this.time = (this.time + dt) % 1000;
    let shafts = 0;
    let beams = 0;
    if (aux && auxTarget && (settings.shafts || settings.occlusion)) {
      const u = aux.uniforms;
      if (settings.shafts) {
        // A point far away along the light, on screen.
        sun.setFromMatrixPosition(camera.matrixWorld).addScaledVector(light, 500);
        sun.applyMatrix4(camera.matrixWorldInverse);
        const ahead = -sun.z / 500;
        sun.applyMatrix4(camera.projectionMatrix);
        const x = sun.x * 0.5 + 0.5;
        const y = sun.y * 0.5 + 0.5;
        const outside = Math.max(0, Math.abs(sun.x) - 1, Math.abs(sun.y) - 1);
        shafts = ahead > 0.05 ? env.shafts * Math.min(1, ahead * 2.5) * Math.max(0, 1 - outside / 1.1) : 0;
        (u.uSunScreen.value as THREE.Vector4).set(x, y, Math.min(1, shafts), camera.aspect);
      } else (u.uSunScreen.value as THREE.Vector4).z = 0;
      beams = settings.shafts && settings.beams ? env.beams : 0;
      if (settings.beams) {
        (u.uBeam.value as THREE.Vector4).set(beams, camera.position.y - 6, 0.06 + 0.05 * env.mist, 60);
        u.tShadow.value = settings.beams.map;
        (u.uShadowNear.value as THREE.Matrix4).copy(settings.beams.near);
        (u.uShadowFar.value as THREE.Matrix4).copy(settings.beams.far);
        (u.uSunDir.value as THREE.Vector3).copy(light);
        (u.uViewToWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
      } else (u.uBeam.value as THREE.Vector4).x = 0;
      if (shafts > 0.001 || beams > 0.001 || settings.occlusion) {
        u.tDepth.value = target.depthTexture;
        (u.uTexel.value as THREE.Vector2).set(1 / auxTarget.width, 1 / auxTarget.height);
        const tan = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
        (u.uView.value as THREE.Vector4).set(camera.near, camera.far, tan * camera.aspect, tan);
        u.uAo.value = settings.occlusion ? 1 : 0;
        this.draw(renderer, aux, auxTarget);
      }
    }
    const u = composite.uniforms;
    if (this.glow && settings.grade && settings.bloom) {
      const [quarter, eighth, sixteenth, up] = this.glowTargets;
      // The threshold follows the exposure: what is near white on screen glows.
      this.blurInto(renderer, target, quarter, 1.5, 1.7 / env.exposure, 1 / settings.scale, null, 0);
      this.blurInto(renderer, quarter, eighth, 1.25, 0, 1, null, 0);
      this.blurInto(renderer, eighth, sixteenth, 1.4, 0, 1, null, 0);
      this.blurInto(renderer, sixteenth, up, 0.9, 0, 1, eighth, 0.8);
      u.tGlow.value = up.texture;
      u.uGlowAmount.value = 0.07;
    } else if (u.uGlowAmount) u.uGlowAmount.value = 0;
    (u.uMood.value as THREE.Vector4).copy(settings.mood);
    u.uPulse.value = settings.pulse;
    this.placeHeat(u.uHeat.value as THREE.Vector4, camera, settings.heat);
    u.tScene.value = target.texture;
    u.uInverseScale.value = 1 / settings.scale;
    u.uExposure.value = env.exposure;
    u.uTime.value = this.time;
    u.uGrade.value = settings.grade ? 1 : 0;
    (u.uLift.value as THREE.Vector3).fromArray(env.lift);
    (u.uGamma.value as THREE.Vector3).fromArray(env.gamma);
    (u.uGain.value as THREE.Vector3).fromArray(env.gain);
    (u.uLook.value as THREE.Vector2).set(env.saturation, env.contrast);
    // 0.18 ( x / 0.18 )^c = ( x 0.18^(1/c - 1) )^c
    (u.uCurve.value as THREE.Vector2).set(env.contrast / 2.4, 0.18 ** (1 / env.contrast - 1));
    // More where the picture is enlarged; a little always, since filtering softens it anyway.
    renderer.getDrawingBufferSize(this.output);
    const enlarged = Math.min(1, Math.max(0, this.output.x / target.width - 1) / 0.4);
    (u.uSharp.value as THREE.Vector3).set(1 / target.width, 1 / target.height, 0.1 + 0.08 * enlarged);
    u.uBlur.value = settings.blur * 0.55;
    u.uAspect.value = camera.aspect;
    if (auxTarget) {
      u.tAux.value = auxTarget.texture;
      (u.uAuxTexel.value as THREE.Vector2).set(1 / auxTarget.width, 1 / auxTarget.height);
      const g = env.glowColor;
      (u.uShaftColor.value as THREE.Color).setRGB(g[0] * 0.4, g[1] * 0.4, g[2] * 0.4);
      (u.uAuxOn.value as THREE.Vector3).set(shafts > 0.001 ? 1 : 0, settings.occlusion ? 1 : 0, beams > 0.001 ? 1 : 0);
    }
    this.draw(renderer, composite, null);
  }

  private blurInto(
    renderer: THREE.WebGLRenderer,
    from: THREE.WebGLRenderTarget,
    to: THREE.WebGLRenderTarget,
    spread: number,
    threshold: number,
    scale: number,
    add: THREE.WebGLRenderTarget | null,
    weight: number,
  ): void {
    const u = this.glow!.uniforms;
    u.tFrom.value = from.texture;
    u.tAdd.value = add ? add.texture : from.texture;
    (u.uStep.value as THREE.Vector2).set(spread / from.width, spread / from.height);
    (u.uGlow.value as THREE.Vector3).set(threshold, scale, weight);
    this.draw(renderer, this.glow!, to);
  }

  /** Where the hot air over the fire is on screen. */
  private placeHeat(out: THREE.Vector4, camera: THREE.PerspectiveCamera, heat: PostSettings['heat']): void {
    out.w = 0;
    if (heat.strength <= 0) return;
    const { sun } = this;
    sun.copy(heat.at);
    sun.y += 0.5;
    sun.applyMatrix4(camera.matrixWorldInverse);
    const depth = -sun.z;
    if (depth < 0.8) return;
    sun.applyMatrix4(camera.projectionMatrix);
    const tan = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    out.set(sun.x * 0.5 + 0.5, sun.y * 0.5 + 0.5, 0.65 / (depth * tan), heat.strength);
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.triangle.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  private disposeTierResources(): void {
    this.composite?.dispose();
    this.aux?.dispose();
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.auxTarget?.dispose();
    this.glow?.dispose();
    this.glow = null;
    for (const t of this.glowTargets) t.dispose();
    this.glowTargets.length = 0;
    this.composite = this.aux = null;
    this.target = this.auxTarget = null;
  }

  dispose(): void {
    this.disposeTierResources();
    this.triangle.geometry.dispose();
  }
}
