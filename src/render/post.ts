/**
 * The post chain: at most one small auxiliary pass (light shafts and, on high,
 * ambient occlusion) and one composite to the canvas that does motion blur,
 * exposure, tone mapping, grade, vignette, grain and the sRGB encode together.
 */
import * as THREE from 'three';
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
			ao = mix( clamp( 1.0 - sum * 0.17, 0.55, 1.0 ), 1.0, smoothstep( 35.0, 70.0, d ) );
		}
	}
	#endif
	gl_FragColor = vec4( shaft, ao, 0.0, 1.0 );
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
uniform vec2 uLook; // saturation, contrast
#ifdef USE_AUX
	uniform sampler2D tAux;
	uniform vec2 uAuxTexel;
	uniform vec3 uShaftColor;
	uniform vec2 uAuxOn; // shafts, occlusion
#endif
#if BLUR_TAPS > 0
	uniform float uBlur;
	uniform float uAspect;
#endif
float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
// Filmic curve (ACES fit by K. Narkowicz), applied per channel.
vec3 filmic( vec3 x ) { return clamp( x * ( 2.51 * x + 0.03 ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 ); }
vec3 encode( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, 0.0 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
void main() {
	vec3 color;
	#if BLUR_TAPS > 0
		vec2 out_ = ( vUv - vec2( 0.5, 0.47 ) ) * vec2( uAspect, 1.0 );
		// Sharp centre: the hero and whatever is ahead stay readable.
		float edge = smoothstep( 0.22, 0.95, length( out_ ) ) * uBlur;
		if ( edge > 0.004 ) {
			vec2 dir = ( vUv - vec2( 0.5, 0.47 ) ) * edge * 0.16;
			float offset = ign( gl_FragCoord.xy );
			color = vec3( 0.0 );
			for ( int i = 0; i < BLUR_TAPS; i ++ ) {
				float t = ( float( i ) + offset ) / float( BLUR_TAPS );
				color += min( texture2D( tScene, vUv - dir * t ).rgb, vec3( 24.0 ) );
			}
			color /= float( BLUR_TAPS );
		} else color = texture2D( tScene, vUv ).rgb;
	#else
		color = texture2D( tScene, vUv ).rgb;
	#endif
	color *= uInverseScale;
	#ifdef USE_AUX
		vec2 aux = ( texture2D( tAux, vUv + uAuxTexel * vec2( 0.75, 0.25 ) ).rg + texture2D( tAux, vUv + uAuxTexel * vec2( -0.25, 0.75 ) ).rg
			+ texture2D( tAux, vUv + uAuxTexel * vec2( -0.75, -0.25 ) ).rg + texture2D( tAux, vUv + uAuxTexel * vec2( 0.25, -0.75 ) ).rg ) * 0.25;
		// Occlusion belongs to indirect light: spare what the sun hits.
		float bright = clamp( dot( color, vec3( 0.25 ) ) - 0.35, 0.0, 1.0 );
		color *= mix( 1.0, aux.g, uAuxOn.y * ( 1.0 - bright * 0.8 ) );
		color += uShaftColor * aux.r * uAuxOn.x;
	#endif
	color *= uExposure;
	if ( uGrade > 0.5 ) {
		color = filmic( color * 0.82 );
		color = pow( max( color * uGain + uLift * ( 1.0 - color ), 0.0 ), 1.0 / uGamma );
		float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
		color = max( mix( vec3( luma ), color, uLook.x ), 0.0 );
		// Contrast as a power around mid grey: shadows deepen without clipping.
		color = 0.18 * pow( color / 0.18, vec3( uLook.y ) );
		vec2 v = ( vUv - 0.5 ) * vec2( 1.12, 1.0 );
		color *= 1.0 - smoothstep( 0.18, 0.85, dot( v, v ) * 2.0 ) * 0.42;
		color = encode( clamp( color, 0.0, 1.0 ) );
		float grain = fract( sin( dot( gl_FragCoord.xy + fract( uTime * 7.13 ) * 61.7, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
		color += grain * 0.022 * ( 1.0 - luma * 0.6 );
	} else {
		// Plain Reinhard with a white point; no look.
		color = color * ( 1.0 + color / 9.0 ) / ( 1.0 + color );
		color = encode( clamp( color, 0.0, 1.0 ) );
	}
	gl_FragColor = vec4( color, 1.0 );
}
`;

export interface PostSettings {
  shafts: boolean;
  occlusion: boolean;
  blur: number;
  grade: boolean;
  /** Factor applied to scene light when the target is 8 bit. */
  scale: number;
}

export class PostChain {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly triangle: THREE.Mesh;
  private composite: THREE.ShaderMaterial | null = null;
  private aux: THREE.ShaderMaterial | null = null;
  target: THREE.WebGLRenderTarget | null = null;
  private auxTarget: THREE.WebGLRenderTarget | null = null;
  private readonly sun = new THREE.Vector3();
  private time = 0;
  private config: TierConfig | null = null;

  constructor(private readonly type: THREE.TextureDataType) {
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
    const useAux = config.auxScale > 0;
    const common = { vertexShader: FULLSCREEN_VERTEX, depthTest: false, depthWrite: false, fog: false, toneMapped: false, blending: THREE.NoBlending };
    this.composite = new THREE.ShaderMaterial({
      ...common,
      name: 'render.composite',
      defines: { BLUR_TAPS: config.blurTaps, ...(useAux ? { USE_AUX: 1 } : {}) },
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
        uLook: { value: new THREE.Vector2(1, 1) },
        uAuxTexel: { value: new THREE.Vector2() },
        uShaftColor: { value: new THREE.Color() },
        uAuxOn: { value: new THREE.Vector2() },
        uBlur: { value: 0 },
        uAspect: { value: 1 },
      },
      fragmentShader: COMPOSITE_FRAGMENT,
    });
    if (useAux) {
      this.aux = new THREE.ShaderMaterial({
        ...common,
        name: 'render.aux',
        defines: { SHAFT_TAPS: config.shaftTaps, ...(config.screenSpaceAO ? { USE_SSAO: 1 } : {}) },
        uniforms: {
          tDepth: { value: null },
          uSunScreen: { value: new THREE.Vector4() },
          uTexel: { value: new THREE.Vector2() },
          uView: { value: new THREE.Vector4() },
          uAo: { value: 0 },
        },
        fragmentShader: AUX_FRAGMENT,
      });
    }
  }

  resize(width: number, height: number): void {
    const config = this.config;
    if (!config) return;
    if (!this.target) {
      const eightBit = this.type === THREE.UnsignedByteType;
      this.target = new THREE.WebGLRenderTarget(width, height, {
        type: this.type,
        samples: config.samples,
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
  }

  /** Runs the passes; the scene has already been drawn into `target`. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, env: EnvironmentModel, light: THREE.Vector3, settings: PostSettings, dt: number): void {
    const { composite, aux, target, auxTarget, sun } = this;
    if (!composite || !target) return;
    this.time = (this.time + dt) % 1000;
    let shafts = 0;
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
      if (shafts > 0.001 || settings.occlusion) {
        u.tDepth.value = target.depthTexture;
        (u.uTexel.value as THREE.Vector2).set(1 / auxTarget.width, 1 / auxTarget.height);
        const tan = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
        (u.uView.value as THREE.Vector4).set(camera.near, camera.far, tan * camera.aspect, tan);
        u.uAo.value = settings.occlusion ? 1 : 0;
        this.draw(renderer, aux, auxTarget);
      }
    }
    const u = composite.uniforms;
    u.tScene.value = target.texture;
    u.uInverseScale.value = 1 / settings.scale;
    u.uExposure.value = env.exposure;
    u.uTime.value = this.time;
    u.uGrade.value = settings.grade ? 1 : 0;
    (u.uLift.value as THREE.Vector3).fromArray(env.lift);
    (u.uGamma.value as THREE.Vector3).fromArray(env.gamma);
    (u.uGain.value as THREE.Vector3).fromArray(env.gain);
    (u.uLook.value as THREE.Vector2).set(env.saturation, env.contrast);
    u.uBlur.value = settings.blur * 0.55;
    u.uAspect.value = camera.aspect;
    if (auxTarget) {
      u.tAux.value = auxTarget.texture;
      (u.uAuxTexel.value as THREE.Vector2).set(1 / auxTarget.width, 1 / auxTarget.height);
      const g = env.glowColor;
      (u.uShaftColor.value as THREE.Color).setRGB(g[0] * 0.4, g[1] * 0.4, g[2] * 0.4);
      (u.uAuxOn.value as THREE.Vector2).set(shafts > 0.001 ? 1 : 0, settings.occlusion ? 1 : 0);
    }
    this.draw(renderer, composite, null);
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
    this.composite = this.aux = null;
    this.target = this.auxTarget = null;
  }

  dispose(): void {
    this.disposeTierResources();
    this.triangle.geometry.dispose();
  }
}
