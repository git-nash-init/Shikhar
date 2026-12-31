/** Pooled marks on the ground that show where an area attack will land and how soon. */
import * as THREE from 'three';
import { GROUND_MARK_GLSL } from '../gameplay/groundMark';

const RINGS = 3;
const SLICES = 20;
/** The ground under a mark is measured on this many points a side, and again after it has moved this far. */
const GRID = 5;
const REMEASURE = 0.3;

interface Marker {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  owner: number;
  used: boolean;
  fade: number;
  /** Where the ground was last measured. */
  x: number;
  z: number;
  y: number;
  heading: number;
  reach: number;
  arc: number;
  ground: Float32Array;
}

const VERTEX = /* glsl */ `
attribute vec2 aPolar;
uniform float uArc;
uniform float uReach;
varying vec2 vAt;
varying float vSide;
void main() {
  float a = aPolar.x * uArc;
  vAt = vec2( sin( a ), cos( a ) ) * aPolar.y * uReach;
  vSide = aPolar.x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;
const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying float vSide;
uniform float uProgress;
uniform float uFade;
uniform float uCone;
uniform float uReach;
uniform float uWave;
uniform float uStrength;
${GROUND_MARK_GLSL}
void main() {
  vec4 mark;
  if ( uWave >= 0.0 ) {
    // The blow has landed: a roll of thrown snow runs outwards.
    float r = length( vAt ) / uReach;
    float ragged = ( gmNoise( vAt * 2.3 ) - 0.5 ) * 0.16;
    float w = r + ragged - uWave;
    float wave = exp( - w * w * 60.0 ) * ( 1.0 - uWave * 0.6 );
    float torn = 0.34 * ( 1.0 - uWave ) * step( r, uWave );
    mark = vec4( mix( vec3( 0.045, 0.04, 0.06 ), vec3( 0.93, 0.95, 1.0 ), wave / max( wave + torn, 0.001 ) ), max( wave * 0.85, torn ) );
  } else {
    mark = groundMark( vAt, uReach, uProgress );
    // The sides of a cone fade out softly.
    mark.a *= 1.0 - uCone * smoothstep( 0.84, 1.0, abs( vSide ) );
  }
  gl_FragColor = vec4( mark.rgb, clamp( mark.a, 0.0, 0.9 ) * uFade * uStrength );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class MarkerPool {
  private readonly markers: Marker[] = [];
  private readonly material: THREE.ShaderMaterial;

  constructor(private parent: THREE.Object3D, private heightAt: (x: number, z: number) => number, size = 6) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      uniforms: { uProgress: { value: 0 }, uFade: { value: 1 }, uCone: { value: 0 }, uArc: { value: 1 }, uReach: { value: 1 }, uWave: { value: -1 }, uStrength: { value: 1 } },
    });
    const count = (RINGS + 1) * (SLICES + 1);
    const polar = new Float32Array(count * 2);
    const index: number[] = [];
    for (let r = 0; r <= RINGS; r++) {
      for (let s = 0; s <= SLICES; s++) {
        const i = r * (SLICES + 1) + s;
        polar[i * 2] = (s / SLICES) * 2 - 1;
        polar[i * 2 + 1] = r / RINGS;
        if (r < RINGS && s < SLICES) {
          if (r > 0) index.push(i, i + SLICES + 1, i + 1);
          index.push(i + 1, i + SLICES + 1, i + SLICES + 2);
        }
      }
    }
    for (let i = 0; i < size; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('aPolar', new THREE.BufferAttribute(polar, 2));
      geometry.setIndex(index);
      const mesh = new THREE.Mesh(geometry, this.material.clone());
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 3;
      mesh.name = 'creature:marker';
      parent.add(mesh);
      this.markers.push({ mesh, owner: -1, used: false, fade: 0, x: NaN, z: NaN, y: 0, heading: 0, reach: 0, arc: 0, ground: new Float32Array(GRID * GRID) });
    }
  }

  begin(): void {
    for (const marker of this.markers) marker.used = false;
  }

  /** `arc` >= PI draws a full ring. `wave` 0..1 shows the shockwave instead of the charge; -1 = off. */
  show(owner: number, x: number, z: number, heading: number, reach: number, arc: number, progress: number, strength = 1, wave = -1): void {
    let marker: Marker | null = null;
    for (const m of this.markers) if (m.owner === owner) marker = m;
    if (!marker) for (const m of this.markers) if (m.owner < 0) marker = m;
    if (!marker) return;
    marker.owner = owner;
    marker.used = true;
    marker.fade = 1;
    const u = marker.mesh.material.uniforms;
    u.uProgress.value = progress;
    u.uFade.value = Math.min(1, progress * 8 + (wave >= 0 ? 1 : 0.2));
    u.uCone.value = arc >= Math.PI ? 0 : 1;
    u.uArc.value = arc;
    u.uReach.value = reach;
    u.uWave.value = wave;
    u.uStrength.value = strength;
    marker.mesh.visible = true;
    const measure = !(Math.abs(marker.x - x) + Math.abs(marker.z - z) < REMEASURE) || marker.reach !== reach;
    if (measure) this.measure(marker, x, z, reach);
    if (measure || Math.abs(marker.heading - heading) > 0.02 || marker.arc !== arc) this.drape(marker, heading, reach, arc);
    marker.mesh.position.set(x, marker.y, z);
  }

  private measure(marker: Marker, x: number, z: number, reach: number): void {
    marker.x = x;
    marker.z = z;
    marker.y = this.heightAt(x, z);
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        marker.ground[i * GRID + j] = this.heightAt(x + ((j / (GRID - 1)) * 2 - 1) * reach, z + ((i / (GRID - 1)) * 2 - 1) * reach) - marker.y;
      }
    }
  }

  /** Lays the mark over the measured ground. */
  private drape(marker: Marker, heading: number, reach: number, arc: number): void {
    marker.heading = heading;
    marker.reach = reach;
    marker.arc = arc;
    const attribute = marker.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const out = attribute.array as Float32Array;
    const { ground } = marker;
    const half = (GRID - 1) / 2;
    let i = 0;
    for (let r = 0; r <= RINGS; r++) {
      const d = r / RINGS;
      for (let s = 0; s <= SLICES; s++) {
        const angle = heading + ((s / SLICES) * 2 - 1) * arc;
        const px = Math.sin(angle) * d;
        const pz = Math.cos(angle) * d;
        const gx = (px + 1) * half;
        const gz = (pz + 1) * half;
        const cx = Math.min(GRID - 2, Math.max(0, Math.floor(gx)));
        const cz = Math.min(GRID - 2, Math.max(0, Math.floor(gz)));
        const fx = gx - cx;
        const fz = gz - cz;
        const at = cz * GRID + cx;
        const near = ground[at] + (ground[at + 1] - ground[at]) * fx;
        const far = ground[at + GRID] + (ground[at + GRID + 1] - ground[at + GRID]) * fx;
        out[i++] = px * reach;
        out[i++] = near + (far - near) * fz + 0.1;
        out[i++] = pz * reach;
      }
    }
    attribute.needsUpdate = true;
  }

  end(dt: number): void {
    for (const marker of this.markers) {
      if (marker.used || marker.owner < 0) continue;
      marker.fade -= dt * 5;
      if (marker.fade <= 0) {
        marker.owner = -1;
        marker.x = NaN;
        marker.mesh.visible = false;
      } else marker.mesh.material.uniforms.uFade.value = marker.fade;
    }
  }

  /** Takes every mark away; the pool itself stays for the next run. */
  clear(): void {
    for (const marker of this.markers) {
      marker.owner = -1;
      marker.x = NaN;
      marker.mesh.visible = false;
    }
  }

  dispose(): void {
    for (const marker of this.markers) {
      this.parent.remove(marker.mesh);
      marker.mesh.geometry.dispose();
      marker.mesh.material.dispose();
    }
    this.markers.length = 0;
    this.material.dispose();
  }
}
