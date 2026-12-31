/** The two shared creature materials: one opaque for seven kinds, one translucent for the wraith. */
import * as THREE from 'three';
import type { MaterialLibrary } from '../../core/types';

const VERTEX_PARS = /* glsl */ `
attribute vec4 aSurf;
varying vec4 vSurf;
varying vec3 vRest;
varying vec4 vFx;
`;
// Bone slot 0 carries per-figure values (flash, dissolve, eye glow, seam glow), so every
// creature can share one material.
const VERTEX_BODY = /* glsl */ `
vSurf = aSurf;
vRest = position;
#ifdef USE_SKINNING
  vFx = getBoneMatrix( 0.0 )[ 0 ];
#else
  vFx = vec4( 0.0, 0.0, 0.5, 0.0 );
#endif
`;
const FRAGMENT_PARS = /* glsl */ `
varying vec4 vSurf;
varying vec3 vRest;
varying vec4 vFx;
float cHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float cNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( cHash( i ), cHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( cHash( i + vec3( 0.0, 1.0, 0.0 ) ), cHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( cHash( i + vec3( 0.0, 0.0, 1.0 ) ), cHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( cHash( i + vec3( 0.0, 1.0, 1.0 ) ), cHash( i + vec3( 1.0 ) ), f.x ), f.y ),
    f.z );
}
`;
const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
{
  float dissolve = vFx.y;
  if ( dissolve > 0.002 && cNoise( vRest * 13.0 ) < dissolve * 1.08 ) discard;
  // Eyes are lit from within only, so a sleeping statue's stay dark.
  diffuseColor.rgb *= 1.0 - 0.8 * vSurf.x;
  if ( vSurf.y > 0.02 ) {
    // Streaks that follow the hair, plus broad clumps.
    float fur = cNoise( vRest * vec3( 70.0, 17.0, 34.0 ) );
    diffuseColor.rgb *= mix( 1.0, 0.7 + 0.6 * fur, vSurf.y );
  }
  if ( vSurf.z > 0.05 ) {
    // Snow leopard rosettes: broken rings around jittered cell centres.
    vec3 p = vRest * vec3( 8.6, 9.6, 8.6 );
    vec3 cell = floor( p - 0.5 );
    float near = 9.0;
    for ( int i = 0; i < 8; i ++ ) {
      vec3 g = cell + vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( ( i >> 2 ) & 1 ) );
      vec3 c = g + 0.5 + 0.42 * ( vec3( cHash( g ), cHash( g + 7.1 ), cHash( g + 3.7 ) ) - 0.5 );
      near = min( near, distance( p, c ) );
    }
    float ring = smoothstep( 0.17, 0.25, near ) * ( 1.0 - smoothstep( 0.36, 0.45, near ) );
    ring *= smoothstep( 0.22, 0.42, cNoise( vRest * 27.0 ) );
    diffuseColor.rgb *= 1.0 - 0.8 * ring * vSurf.z;
    diffuseColor.rgb *= 1.0 - 0.14 * ( 1.0 - smoothstep( 0.1, 0.26, near ) ) * vSurf.z;
  }
}
`;
const FRAGMENT_GLOW = /* glsl */ `
#include <emissivemap_fragment>
{
  totalEmissiveRadiance += vColor.rgb * vSurf.x * ( 0.05 + vFx.z * 1.5 );
  if ( vSurf.w > 0.05 ) {
    float seam = abs( cNoise( vRest * vec3( 4.2, 3.6, 4.2 ) + 3.0 ) - 0.5 );
    float line = 1.0 - smoothstep( 0.012, 0.045, seam );
    diffuseColor.rgb *= 1.0 - 0.5 * line * vSurf.w;
    float halo = 1.0 - smoothstep( 0.0, 0.11, seam );
    totalEmissiveRadiance += vec3( 1.0, 0.42, 0.1 ) * ( line * 2.6 + halo * 0.35 ) * vFx.w * vSurf.w;
  }
  totalEmissiveRadiance += vec3( 1.0, 0.82, 0.7 ) * vFx.x * 0.55;
}
`;
const WRAITH_COLOR = /* glsl */ `
#include <color_fragment>
{
  float torn = cNoise( vRest * vec3( 11.0, 3.2, 11.0 ) );
  // Holes and ragged edges grow towards the hem.
  float hem = 1.0 - smoothstep( 0.2, 1.7, vRest.y );
  if ( torn < hem * 0.5 + vFx.y * 1.05 ) discard;
  diffuseColor.rgb *= 0.75 + 0.5 * torn;
}
`;
const WRAITH_OPAQUE = /* glsl */ `
{
  float facing = abs( dot( normalize( normal ), normalize( vViewPosition ) ) );
  float rim = pow( 1.0 - facing, 1.6 );
  diffuseColor.a *= clamp( 0.5 + 0.5 * rim + vSurf.x, 0.0, 1.0 );
  outgoingLight += vec3( 0.28, 0.58, 0.85 ) * ( rim * 0.5 + 0.1 ) * ( 0.6 + vFx.z * 0.5 );
}
#include <opaque_fragment>
`;

function patch(material: THREE.Material, key: string, edit: (shader: { vertexShader: string; fragmentShader: string }) => void): void {
  const before = material.onBeforeCompile;
  const beforeKey = material.customProgramCacheKey.call(material);
  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
    before.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`);
    edit(shader);
  };
  material.customProgramCacheKey = () => `${beforeKey}|${key}`;
}

export interface CreatureMaterials {
  solid: THREE.Material;
  mist: THREE.Material;
  dispose(): void;
}

export function createCreatureMaterials(library: MaterialLibrary): CreatureMaterials {
  // Slightly unusual colours: if the library caches by options, these instances stay ours to adjust.
  const solid = library.standard({ color: 0xfffefd, roughness: 0.86 });
  solid.vertexColors = true;
  patch(solid, 'creature-solid', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace('#include <emissivemap_fragment>', FRAGMENT_GLOW);
  });
  const mist = library.standard({ color: 0xfefdff, roughness: 0.55, transparent: true, opacity: 0.92 });
  mist.vertexColors = true;
  mist.transparent = true;
  // Writing depth keeps the folds from showing through one another.
  mist.depthWrite = true;
  mist.side = THREE.DoubleSide;
  mist.forceSinglePass = true;
  patch(mist, 'creature-mist', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', WRAITH_COLOR)
      .replace('#include <emissivemap_fragment>', FRAGMENT_GLOW)
      .replace('#include <opaque_fragment>', WRAITH_OPAQUE);
  });
  return {
    solid,
    mist,
    dispose() {
      solid.dispose();
      mist.dispose();
    },
  };
}
