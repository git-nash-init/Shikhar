/** Pooled ground decals that show where an area attack will land and how soon. */
import * as THREE from 'three';

const RINGS = 5;
const SLICES = 40;

interface Marker {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  owner: number;
  used: boolean;
  fade: number;
  x: number;
  z: number;
  heading: number;
  reach: number;
  arc: number;
}

const VERTEX = /* glsl */ `
attribute vec2 aPolar;
varying vec2 vPolar;
void main() {
  vPolar = aPolar;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;
const FRAGMENT = /* glsl */ `
varying vec2 vPolar;
uniform float uProgress;
uniform float uFade;
uniform float uCone;
uniform float uReach;
uniform float uWave;
uniform float uStrength;
void main() {
  float r = vPolar.y;
  float side = abs( vPolar.x );
  // Outline of constant width in metres.
  float edge = smoothstep( 1.0 - 0.11 / uReach, 1.0 - 0.05 / uReach, r ) * ( 1.0 - smoothstep( 1.0 - 0.02 / uReach, 1.0, r ) );
  float flank = uCone * smoothstep( 0.93, 0.98, side ) * smoothstep( 0.05, 0.15, r );
  float line = max( edge, flank );
  float fill = 1.0 - smoothstep( uProgress - 0.02, uProgress + 0.01, r );
  float front = fill * smoothstep( uProgress - 0.14, uProgress, r );
  // Clear in the middle so the ground stays visible; the closing front carries the timing.
  float alpha = 0.05 + 0.1 * r * r + 0.13 * fill + 0.42 * front + 0.8 * line;
  vec3 color = mix( vec3( 1.0, 0.1, 0.015 ), vec3( 1.0, 0.45, 0.1 ), max( front, line * 0.6 ) );
  if ( uWave >= 0.0 ) {
    // Shockwave rolling outwards after a slam.
    float w = r - uWave;
    float wave = exp( - w * w * 90.0 );
    color = mix( color, vec3( 1.0, 0.95, 0.88 ), wave );
    alpha = wave * 0.95 + 0.3 * ( 1.0 - uWave ) * step( r, uWave );
  }
  gl_FragColor = vec4( color * 1.25, clamp( alpha, 0.0, 0.92 ) * uFade * uStrength );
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
      uniforms: { uProgress: { value: 0 }, uFade: { value: 1 }, uCone: { value: 0 }, uReach: { value: 1 }, uWave: { value: -1 }, uStrength: { value: 1 } },
    });
    const count = (RINGS + 1) * (SLICES + 1);
    const polar = new Float32Array(count * 2);
    const index: number[] = [];
    for (let r = 0; r <= RINGS; r++) {
      for (let s = 0; s <= SLICES; s++) {
        const i = r * (SLICES + 1) + s;
        polar[i * 2] = (s / SLICES) * 2 - 1;
        polar[i * 2 + 1] = r / RINGS;
        if (r < RINGS && s < SLICES) index.push(i, i + SLICES + 1, i + 1, i + 1, i + SLICES + 1, i + SLICES + 2);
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
      this.markers.push({ mesh, owner: -1, used: false, fade: 0, x: NaN, z: NaN, heading: 0, reach: 0, arc: 0 });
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
    u.uReach.value = reach;
    u.uWave.value = wave;
    u.uStrength.value = strength;
    marker.mesh.visible = true;
    const moved = Math.abs(marker.x - x) + Math.abs(marker.z - z) > 0.02 || Math.abs(marker.heading - heading) > 0.01;
    if (moved || marker.reach !== reach || marker.arc !== arc) this.drape(marker, x, z, heading, reach, arc);
  }

  /** Lays the decal over the ground. */
  private drape(marker: Marker, x: number, z: number, heading: number, reach: number, arc: number): void {
    marker.x = x;
    marker.z = z;
    marker.heading = heading;
    marker.reach = reach;
    marker.arc = arc;
    const attribute = marker.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const out = attribute.array as Float32Array;
    const y0 = this.heightAt(x, z);
    marker.mesh.position.set(x, y0, z);
    let i = 0;
    for (let r = 0; r <= RINGS; r++) {
      const d = (r / RINGS) * reach;
      for (let s = 0; s <= SLICES; s++) {
        const angle = heading + ((s / SLICES) * 2 - 1) * arc;
        const px = Math.sin(angle) * d;
        const pz = Math.cos(angle) * d;
        out[i++] = px;
        out[i++] = (r === 0 ? 0 : this.heightAt(x + px, z + pz) - y0) + 0.07;
        out[i++] = pz;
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

  clear(): void {
    for (const marker of this.markers) {
      marker.owner = -1;
      marker.x = NaN;
      marker.mesh.visible = false;
      // Frees the GPU side; three uploads again if the pool is used in a later run.
      marker.mesh.geometry.dispose();
      marker.mesh.material.dispose();
    }
  }

  dispose(): void {
    this.clear();
    for (const marker of this.markers) this.parent.remove(marker.mesh);
    this.markers.length = 0;
    this.material.dispose();
  }
}
