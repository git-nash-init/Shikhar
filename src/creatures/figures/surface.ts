/** The two shared creature materials: one opaque for seven kinds, one translucent for the wraith. */
import * as THREE from 'three';
import type { MaterialLibrary } from '../../core/types';

/** Hair length in metres for `aSurf.y` = 1. */
export const FUR_LENGTH = 0.2;

const VERTEX_PARS = /* glsl */ `
attribute vec4 aSurf;
// 1, 2, 3... on the copies of a coat; reads 0 on a body, which has no such attribute.
attribute float aLayer;
uniform float uShell;
varying vec4 vSurf;
varying vec3 vRest;
varying vec4 vFx;
varying vec4 vMore;
varying float vLayer;
varying float vNearer;
`;
// Bone slot 0 carries per-figure values, so every creature can share one material.
// Column 0: flash, dissolve, eye glow, seam glow. Column 1: fur shells on, snow on the coat.
const VERTEX_BODY = /* glsl */ `
vSurf = aSurf;
vRest = position;
#ifdef USE_SKINNING
  {
    mat4 fxBone = getBoneMatrix( 0.0 );
    vFx = fxBone[ 0 ];
    vMore = fxBone[ 1 ];
  }
#else
  vFx = vec4( 0.0, 0.0, 0.5, 0.0 );
  vMore = vec4( 0.0 );
#endif
// Eyes, teeth and tongue are closed shapes, seen from behind through a head that has faded away:
// they fade by the nearest part of the head round them, not by their own distance.
// The far side of a coat does the same, or its tufts would hang in the air.
vNearer = 0.0;
#ifdef USE_SKINNING
vNearer = max( 0.0, -normalize( transformedNormal ).z ) * min( 1.5, 0.9 * position.y );
if ( aSurf.x > 0.02 || ( aSurf.y < 0.015 && aSurf.w < 0.05 && aSurf.z < 1.5 ) ) {
  mat4 fxView = modelViewMatrix * skinMatrix;
  float back = ( fxView * vec4( 0.0, 0.0, -0.27 * position.y, 0.0 ) ).z;
  float across = ( fxView * vec4( -2.0 * position.x, 0.0, 0.0, 0.0 ) ).z;
  // From the front the brow and the muzzle go first: never later than those.
  vNearer = max( max( vNearer, 0.07 * position.y ), max( back, across ) );
}
#endif
// Fur: the body is drawn several times, each copy a little further out along the hair.
vLayer = aLayer * uShell;
{
  float hair = aSurf.y * ${FUR_LENGTH.toFixed(2)};
  vec3 comb = vec3( 0.0, -0.66, -0.66 );
  comb -= normal * dot( comb, normal );
  float up = mix( 0.4, vLayer, vMore.x );
  transformed += normal * hair * up * ( 0.86 - 0.3 * up ) + comb * hair * up * ( 0.45 + up );
}
`;
const VERTEX_MIST = VERTEX_BODY.slice(0, VERTEX_BODY.indexOf('// Fur:')) + 'vLayer = 0.0;\n';
const FRAGMENT_PARS = /* glsl */ `
varying vec4 vSurf;
varying vec3 vRest;
varying vec4 vFx;
varying vec4 vMore;
varying float vLayer;
varying float vNearer;
uniform vec3 uRim;
uniform mediump sampler3D uNoise;
uniform float uNoiseSize;
float cHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float cNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  // One look-up in a block of random numbers; the hardware blends the eight corners.
  return texture( uNoise, ( i + f + 0.5 ) / uNoiseSize ).r;
}
`;
const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
float cFur = smoothstep( 0.015, 0.09, vSurf.y );
float cIce = step( 1.5, vSurf.z );
float cGrain = 0.5;
{
  // A body that brushes past the lens thins out instead of filling the screen with its hair.
  float near = 1.0 - smoothstep( 0.8, 1.9, vViewPosition.z - vNearer );
  if ( near > 0.01 && fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) < near * 1.02 ) discard;
  float dissolve = vFx.y;
  if ( dissolve > 0.002 && cNoise( vRest * 13.0 ) < dissolve * 1.08 ) discard;
  // Eyes are lit from within only, so a sleeping statue's stay dark.
  diffuseColor.rgb *= 1.0 - 0.5 * vSurf.x;
  if ( cFur > 0.01 ) {
    // Strands: as fine as the pixels allow, so distant coats do not sparkle.
    float level = log2( clamp( 520.0 / max( 1.0, vViewPosition.z ), 40.0, 230.0 ) / ( 1.0 + vSurf.y * 1.6 ) );
    float f0 = exp2( floor( level ) );
    float strand = mix( cNoise( vRest * f0 ), cNoise( vRest * f0 * 2.0 ), fract( level ) );
    float clump = cNoise( vRest * vec3( 19.0, 11.0, 13.0 ) );
    if ( vMore.x > 0.5 ) {
      if ( vLayer > 0.01 ) {
        if ( vSurf.y < 0.02 || mix( strand * 0.86 + clump * 0.2, strand * 0.56 + clump * 0.56, smoothstep( 0.3, 0.7, vSurf.y ) ) < 0.24 + 0.54 * vLayer ) discard;
      }
      // Dark at the roots, bright at the tips.
      diffuseColor.rgb *= mix( 1.0, 0.6 + 0.56 * vLayer, cFur ) * ( 0.86 + 0.28 * clump );
    } else {
      float streak = cNoise( vRest * vec3( f0, f0 * 0.3, f0 * 0.45 ) );
      diffuseColor.rgb *= mix( 1.0, 0.62 + 0.42 * streak + 0.34 * clump, cFur );
    }
    cGrain = strand;
  } else if ( vLayer > 0.01 ) discard;
  if ( vSurf.z > 0.05 && cIce < 0.5 ) {
    // Snow leopard rosettes: broken rings around jittered cell centres.
    vec3 p = vRest * vec3( 8.8, 9.6, 8.8 );
    vec3 cell = floor( p - 0.5 );
    float near = 9.0;
    for ( int i = 0; i < 8; i ++ ) {
      vec3 g = cell + vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( ( i >> 2 ) & 1 ) );
      vec3 c = g + 0.5 + 0.5 * ( vec3( cHash( g ), cHash( g + 7.1 ), cHash( g + 3.7 ) ) - 0.5 );
      near = min( near, distance( p, c ) );
    }
    float ragged = cNoise( vRest * 31.0 );
    near += ( ragged - 0.5 ) * 0.12;
    float ring = smoothstep( 0.15, 0.24, near ) * ( 1.0 - smoothstep( 0.35, 0.44, near ) );
    ring *= smoothstep( 0.24, 0.44, cNoise( vRest * 23.0 + 5.0 ) );
    diffuseColor.rgb *= 1.0 - 0.93 * ring * vSurf.z;
    diffuseColor.rgb *= 1.0 - 0.2 * ( 1.0 - smoothstep( 0.1, 0.26, near ) ) * vSurf.z;
  }
  if ( cIce > 0.5 ) {
    // Glacier ice: pale fractures and cloudy bubbles inside deep blue.
    float vein = abs( cNoise( vRest * vec3( 15.0, 12.0, 15.0 ) ) - 0.5 );
    float cloud = cNoise( vRest * 34.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.95, 1.0 ), ( 1.0 - smoothstep( 0.0, 0.05, vein ) ) * 0.6 );
    diffuseColor.rgb *= 0.72 + 0.5 * cloud;
  }
  if ( vSurf.w > 0.05 ) {
    // Stone: coarse blotches, fine grit, pits.
    float blotch = cNoise( vRest * 6.0 );
    float grit = cNoise( vRest * 58.0 );
    float pit = smoothstep( 0.68, 0.8, cNoise( vRest * 23.0 ) );
    diffuseColor.rgb *= mix( 1.0, ( 0.72 + 0.4 * blotch + 0.28 * ( grit - 0.5 ) ) * ( 1.0 - 0.35 * pit ), vSurf.w );
    cGrain = grit * 0.4 + blotch * 0.4 - pit * 0.5;
  }
  if ( vMore.y > 0.01 ) {
    // Snow settles on whatever faces the sky.
    float up = dot( normalize( vNormal ), ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
    float snow = smoothstep( 0.42, 0.72, up * ( 0.6 + 0.4 * vMore.y ) + ( cNoise( vRest * 9.0 ) - 0.5 ) * 0.55 ) * vMore.y * ( 1.0 - vSurf.x );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.88, 0.92, 0.97 ), snow * ( 0.5 + 0.5 * cFur ) );
  }
}
`;
/**
 * The same coats on a phone: no layers, one or two look-ups of noise per pixel, and
 * the leopard's rosettes from one cell instead of eight.
 */
const FRAGMENT_COLOR_PLAIN = /* glsl */ `
#include <color_fragment>
float cFur = smoothstep( 0.015, 0.09, vSurf.y );
float cIce = step( 1.5, vSurf.z );
{
  float near = 1.0 - smoothstep( 0.7, 1.5, vViewPosition.z - vNearer );
  if ( near > 0.01 && fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) < near * 1.02 ) discard;
  // Locks of hair hang down and back; stone and ice are speckled evenly.
  vec3 grainAt = vSurf.w > 0.05 ? vRest * 11.0 : cIce > 0.5 ? vRest * 15.0 : vRest * vec3( 44.0, 13.0, 21.0 ) + vRest.zxy * 7.0;
  float grain = cNoise( grainAt );
  if ( vFx.y > 0.002 && grain * 0.6 + cHash( floor( vRest * 24.0 ) ) * 0.4 < vFx.y * 1.08 ) discard;
  diffuseColor.rgb *= 1.0 - 0.5 * vSurf.x;
  // Single strands, only where they can be made out: further away they would only shimmer.
  float stone = step( 0.05, vSurf.w ) * step( vSurf.y, 0.05 );
  float close = max( cFur, stone ) * ( 1.0 - smoothstep( 5.0, 13.0, vViewPosition.z ) );
  float strand = close > 0.01 ? cNoise( stone > 0.5 ? vRest * vec3( 37.0, 52.0, 37.0 ) : vRest * vec3( 120.0, 26.0, 78.0 ) + vec3( 0.0, grain * 2.5, vRest.x * 30.0 ) ) : 0.5;
  diffuseColor.rgb *= mix( 1.0, 0.7 + 0.6 * grain, cFur ) * mix( 1.0, 0.52 + 0.96 * strand, close * ( 1.0 - stone ) );
  // Weathered stone: pits, pale worn grain and lichen in broad patches.
  diffuseColor.rgb *= mix( 1.0, 0.8 + 0.4 * strand - 0.18 * ( 1.0 - smoothstep( 0.2, 0.36, strand ) ), close * stone );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.86, 0.9, 0.74 ), stone * smoothstep( 0.58, 0.74, grain ) );
  if ( vSurf.z > 0.05 && cIce < 0.5 ) {
    vec3 p = vRest * vec3( 8.8, 9.6, 8.8 );
    p.xz += 0.5 * mod( floor( p.y ), 2.0 );
    vec3 g = floor( p );
    float h = cHash( g + 0.5 );
    float d = distance( p, g + 0.5 + 0.12 * ( vec3( h, fract( h * 7.0 ), fract( h * 13.0 ) ) - 0.5 ) ) + ( grain - 0.5 ) * 0.16;
    float ring = smoothstep( 0.14, 0.22, d ) * ( 1.0 - smoothstep( 0.33, 0.41, d ) ) * smoothstep( 0.18, 0.4, grain + 0.25 * h );
    diffuseColor.rgb *= 1.0 - 0.9 * ring * vSurf.z;
  }
  if ( cIce > 0.5 ) diffuseColor.rgb = mix( diffuseColor.rgb * ( 0.75 + 0.5 * grain ), vec3( 0.86, 0.95, 1.0 ), ( 1.0 - smoothstep( 0.0, 0.05, abs( grain - 0.5 ) ) ) * 0.6 );
  diffuseColor.rgb *= mix( 1.0, 0.62 + 0.7 * grain, vSurf.w );
  if ( vMore.y > 0.01 ) {
    float up = dot( normalize( vNormal ), ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
    float snow = smoothstep( 0.42, 0.72, up * ( 0.6 + 0.4 * vMore.y ) + ( grain - 0.5 ) * 0.5 ) * vMore.y * ( 1.0 - vSurf.x );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.88, 0.92, 0.97 ), snow * ( 0.5 + 0.5 * cFur ) );
  }
}
`;
const FRAGMENT_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
// Fur and stone are dull, claws, noses and eyes are wet, ice shines.
roughnessFactor = mix( mix( 0.42, 0.94, max( cFur, vSurf.w ) ), 0.16, max( cIce, vSurf.x ) );
`;
const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
if ( vSurf.w > 0.05 || ( cFur > 0.05 && vMore.x < 0.5 ) ) {
  // Relief from the grain, by screen derivatives.
  vec3 dx = dFdx( vViewPosition );
  vec3 dy = dFdy( vViewPosition );
  vec3 r1 = cross( dy, normal );
  vec3 r2 = cross( normal, dx );
  float det = dot( dx, r1 );
  float amount = vSurf.w > 0.05 ? 0.012 : 0.006;
  vec3 slope = sign( det ) * ( dFdx( cGrain ) * r1 + dFdy( cGrain ) * r2 ) * amount;
  normal = normalize( abs( det ) * normal + slope );
}
`;
const FRAGMENT_GLOW = /* glsl */ `
#include <emissivemap_fragment>
{
  // Animal eyes only shine in the dark; those of monsters burn at any hour.
  float shine = max( smoothstep( 0.75, 0.95, vSurf.x ), min( 1.0, uRim.b * 0.9 ) );
  totalEmissiveRadiance += vColor.rgb * vSurf.x * ( 0.05 + vFx.z * mix( 0.05, 1.15, shine ) );
  if ( vSurf.w > 0.05 ) {
    float seam = abs( cNoise( vRest * vec3( 4.2, 3.6, 4.2 ) + 3.0 ) - 0.5 );
    float line = 1.0 - smoothstep( 0.01, 0.034, seam );
    diffuseColor.rgb *= 1.0 - 0.6 * line * vSurf.w;
    float halo = 1.0 - smoothstep( 0.0, 0.12, seam );
    totalEmissiveRadiance += vec3( 1.0, 0.36, 0.07 ) * ( line * 3.2 + halo * halo * 0.5 ) * vFx.w * vSurf.w;
  }
  totalEmissiveRadiance += vec3( 1.0, 0.82, 0.7 ) * vFx.x * 0.45;
}
`;
const FRAGMENT_RIM = /* glsl */ `
{
  vec3 toEye = normalize( vViewPosition );
  float facing = clamp( dot( normal, toEye ), 0.0, 1.0 );
  float rim = pow( 1.0 - facing, 2.6 );
  // Light catching the outline, strongest from above: what keeps a dark animal readable at night.
  float sky = 0.55 + 0.45 * dot( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  outgoingLight += uRim * ( diffuseColor.rgb * 0.7 + 0.1 ) * ( rim * 1.5 * sky + 0.16 );
  if ( cIce > 0.5 ) outgoingLight += vec3( 0.16, 0.42, 0.6 ) * pow( 1.0 - facing, 1.7 ) * ( 0.35 + 0.65 * max( uRim.b, 0.35 ) );
  // A fixed catch-light keeps the eyes alive in any light.
  if ( vSurf.x > 0.02 || ( cFur < 0.01 && vSurf.w < 0.05 && cIce < 0.5 ) ) {
    float glint = pow( max( 0.0, dot( normal, normalize( toEye + vec3( 0.25, 0.75, 0.1 ) ) ) ), 90.0 );
    outgoingLight += vec3( glint * ( 0.12 + 0.8 * step( 0.02, vSurf.x ) ) );
  }
}
#include <opaque_fragment>
`;
const MIST_GLOW = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += vColor.rgb * vSurf.x * ( 0.2 + vFx.z * 1.3 ) + vec3( 1.0, 0.82, 0.7 ) * vFx.x * 0.55;
`;
const WRAITH_COLOR = /* glsl */ `
#include <color_fragment>
{
  // A body that brushes past the lens thins out instead of filling the screen with its hair.
  float near = 1.0 - smoothstep( 0.9, 2.2, vViewPosition.z - vNearer );
  if ( near > 0.01 && fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) < near * 1.02 ) discard;
  // aSurf.y: how torn the cloth is here; aSurf.z runs across a strip of cloth.
  float torn = cNoise( vRest * vec3( 15.0, 3.4, 15.0 ) );
  float fine = cNoise( vRest * vec3( 46.0, 13.0, 46.0 ) );
  float worn = vSurf.y * 0.56 + vFx.y * 1.05;
  if ( torn * 0.75 + fine * 0.25 < worn ) discard;
  diffuseColor.rgb *= 0.55 + 0.6 * torn + 0.25 * fine;
  diffuseColor.a *= smoothstep( worn, worn + 0.12, torn * 0.75 + fine * 0.25 );
}
`;
const WRAITH_OPAQUE = /* glsl */ `
{
  float facing = abs( dot( normalize( normal ), normalize( vViewPosition ) ) );
  float rim = pow( 1.0 - facing, 1.5 );
  // Thin where it faces you, bright where it turns away; the light inside shines through the chest.
  float heart = exp( - dot( vRest - vec3( 0.0, 1.95, 0.04 ), vRest - vec3( 0.0, 1.95, 0.04 ) ) * 7.0 );
  diffuseColor.a *= clamp( 0.4 + 0.6 * rim + vSurf.x + vSurf.z, 0.0, 1.0 );
  outgoingLight += vec3( 0.2, 0.52, 0.82 ) * ( rim * 0.6 + 0.07 ) * ( 0.55 + vFx.z * 0.4 ) * ( 1.0 - vSurf.z );
  outgoingLight += vec3( 0.25, 0.75, 1.0 ) * heart * ( 0.35 + vFx.z * 0.5 ) * ( 1.0 - vSurf.z );
}
#include <opaque_fragment>
`;

function patch(material: THREE.Material, key: string, uniforms: Record<string, THREE.IUniform>, vertexBody: string, edit: (shader: { vertexShader: string; fragmentShader: string }) => void): void {
  const before = material.onBeforeCompile;
  const beforeKey = material.customProgramCacheKey.call(material);
  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexBody}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`);
    edit(shader);
  };
  material.customProgramCacheKey = () => `${beforeKey}|${key}`;
}

export interface CreatureMaterials {
  solid: THREE.Material;
  mist: THREE.Material;
  /** Light on the outlines, set from the hour and the weather. */
  rim: THREE.Color;
  /** Fur layers drawn over the skin of the nearest bodies; 0 on the low tier. */
  shells: number;
  dispose(): void;
}

/** The random numbers behind `cNoise`, repeating every `size` cells: working them out per pixel was the dearest part of a coat. */
export function createNoiseBlock(size: number): THREE.Data3DTexture {
  const data = new Uint8Array(size ** 3);
  let seed = 48271;
  for (let i = 0; i < data.length; i++) data[i] = (seed = (seed * 16807) % 2147483647) >>> 23;
  const block = new THREE.Data3DTexture(data, size, size, size);
  block.format = THREE.RedFormat;
  block.type = THREE.UnsignedByteType;
  block.minFilter = block.magFilter = THREE.LinearFilter;
  block.wrapS = block.wrapT = block.wrapR = THREE.RepeatWrapping;
  block.unpackAlignment = 1;
  block.needsUpdate = true;
  return block;
}

export function createCreatureMaterials(library: MaterialLibrary, shells: number, plain = false): CreatureMaterials {
  // Slightly unusual colours: if the library caches by options, these instances stay ours to adjust.
  const rim = new THREE.Color(0, 0, 0);
  const noise = createNoiseBlock(plain ? 32 : 64);
  const uniforms = { uNoise: { value: noise }, uNoiseSize: { value: noise.image.width }, uShell: { value: shells > 0 ? 1 / shells : 0 }, uRim: { value: rim } };
  const solid = library.standard({ color: 0xfffefd, roughness: 0.86 });
  solid.vertexColors = true;
  patch(solid, plain ? 'creature-plain' : 'creature-solid', uniforms, VERTEX_BODY, (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', plain ? FRAGMENT_COLOR_PLAIN : FRAGMENT_COLOR)
      .replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGH)
      .replace('#include <normal_fragment_maps>', plain ? '#include <normal_fragment_maps>' : FRAGMENT_NORMAL)
      .replace('#include <opaque_fragment>', FRAGMENT_RIM)
      .replace('#include <emissivemap_fragment>', FRAGMENT_GLOW);
  });
  const mist = library.standard({ color: 0xfefdff, roughness: 0.55, transparent: true, opacity: 0.92 });
  mist.vertexColors = true;
  mist.transparent = true;
  // Layers of cloth show through one another.
  mist.depthWrite = false;
  mist.side = THREE.DoubleSide;
  mist.forceSinglePass = true;
  patch(mist, 'creature-mist', uniforms, VERTEX_MIST, (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', WRAITH_COLOR)
      .replace('#include <emissivemap_fragment>', MIST_GLOW)
      .replace('#include <opaque_fragment>', WRAITH_OPAQUE);
  });
  return {
    solid,
    mist,
    rim,
    shells,
    dispose() {
      solid.dispose();
      mist.dispose();
      noise.dispose();
    },
  };
}
