/**
 * The scanned surfaces (public/assets/tex) as two texture arrays, one layer per surface:
 *   colour   RGB albedo in sRGB encoding (decoded in the shader), A height
 *   data     RG normal.xy (OpenGL), B roughness, A occlusion
 * Two texture units and two fetches per surface, however many surfaces there are.
 *
 * Every layer first holds a picture drawn from the generated detail tiles, so the
 * game never waits for a file and a file that fails to load costs only its look.
 * Files are decoded off the main thread and at most one layer is uploaded per frame.
 */
import * as THREE from 'three';
import { DETAIL_LAYERS, type DetailLayer } from './detailTextures';
import { PHOTO_SURFACES } from './photoAssets';
import type { TierConfig } from './tiers';

export type PhotoName = (typeof PHOTO_SURFACES)[number]['name'];

export function photoIndex(name: PhotoName): number {
  return PHOTO_SURFACES.findIndex((surface) => surface.name === name);
}

/** Generated tile that stands in for each scan until it has loaded. */
const STAND_IN: Record<PhotoName, DetailLayer> = {
  meadow: 'ground',
  forest: 'ground',
  trail: 'ground',
  pebbles: 'stone',
  cliff: 'rock',
  boulder: 'rock',
  snow: 'snow',
  packed: 'snow',
  bark: 'bark',
  planks: 'wood',
  masonry: 'stone',
};

const VERTEX = 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

const PACK_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform highp sampler2DArray tDetail;
uniform sampler2D tDiff;
uniform sampler2D tNor;
uniform sampler2D tArh;
uniform float uLayer; // generated tile, or -1 to pack the three files
uniform float uData;
uniform vec3 uMean;
uniform float uRough;
vec3 encode( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, 0.0 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
void main() {
	if ( uLayer < 0.0 ) {
		vec4 arh = texture2D( tArh, vUv );
		gl_FragColor = uData > 0.5 ? vec4( texture2D( tNor, vUv ).rg, arh.g, arh.r ) : vec4( texture2D( tDiff, vUv ).rgb, arh.b );
	} else {
		vec4 t = texture( tDetail, vec3( vUv * 2.0, uLayer ) );
		gl_FragColor = uData > 0.5
			? vec4( t.rg, clamp( uRough + ( t.b - 0.5 ) * 0.4, 0.0, 1.0 ), 1.0 )
			: vec4( encode( uMean * ( 0.4 + t.a * 1.2 ) ), t.a );
	}
}
`;

interface LoadedLayer {
  index: number;
  images: ImageBitmap[];
  textures: THREE.Texture[];
}

const FILES = ['diff', 'nor', 'arh'] as const;

export function assetUrl(path: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base}assets/${path}`;
}

/** Decodes a picture off the main thread at the given width. Null when it is missing or broken. */
export async function loadBitmap(path: string, width: number): Promise<ImageBitmap | null> {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const response = await fetch(assetUrl(path));
    if (!response.ok) return null;
    const blob = await response.blob();
    // three cannot flip a bitmap while uploading it, so it has to come out of the decoder bottom row first.
    // Scaling is part of the same call, which keeps it off the main thread too.
    return await createImageBitmap(blob, {
      imageOrientation: 'flipY',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
      resizeWidth: width,
      resizeQuality: 'medium',
    });
  } catch {
    return null;
  }
}

function release(layer: LoadedLayer): void {
  for (const texture of layer.textures) texture.dispose();
  for (const image of layer.images) image.close();
}

export function bitmapTexture(image: ImageBitmap, mipmaps: boolean): THREE.Texture {
  const texture = new THREE.Texture(image as unknown as HTMLImageElement);
  texture.flipY = false;
  texture.generateMipmaps = mipmaps;
  texture.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export class PhotoTextures {
  readonly color: THREE.IUniform<THREE.Texture | null> = { value: null };
  readonly data: THREE.IUniform<THREE.Texture | null> = { value: null };
  /** Number of scans on the GPU; the rest are stand-ins. */
  loaded = 0;
  /** Bumped whenever a layer changes. */
  version = 0;

  private colorTarget: THREE.WebGLArrayRenderTarget | null = null;
  private dataTarget: THREE.WebGLArrayRenderTarget | null = null;
  private sizes = { color: 0, data: 0 };
  private anisotropy = 1;
  private standInsDue = false;
  /** Surfaces drawn since the smaller copies were last made. */
  private stale = 0;
  private readonly ready: LoadedLayer[] = [];
  /** Changes with every (re)load so late files of an earlier tier are dropped. */
  private ticket = 0;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly triangle: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(detail: THREE.IUniform<THREE.DataArrayTexture>) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.triangle = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        name: 'render.packSurface',
        vertexShader: VERTEX,
        fragmentShader: PACK_FRAGMENT,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
        toneMapped: false,
        fog: false,
        uniforms: {
          tDetail: detail,
          tDiff: { value: null },
          tNor: { value: null },
          tArh: { value: null },
          uLayer: { value: 0 },
          uData: { value: 0 },
          uMean: { value: new THREE.Vector3() },
          uRough: { value: 0.8 },
        },
      }),
    );
    this.triangle.frustumCulled = false;
    this.scene.add(this.triangle);
  }

  configure(config: TierConfig['photo'], maxAnisotropy: number): void {
    const anisotropy = Math.min(config.anisotropy, maxAnisotropy);
    if (config.color === this.sizes.color && config.data === this.sizes.data && anisotropy === this.anisotropy) return;
    this.sizes = { color: config.color, data: config.data };
    this.anisotropy = anisotropy;
    this.releaseTargets();
    const make = (size: number, name: string) => {
      const target = new THREE.WebGLArrayRenderTarget(size, size, PHOTO_SURFACES.length, {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        colorSpace: THREE.NoColorSpace,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping,
        generateMipmaps: true,
        depthBuffer: false,
      });
      target.texture.anisotropy = anisotropy;
      target.texture.name = name;
      return target;
    };
    this.colorTarget = make(config.color, 'render.photoColor');
    this.dataTarget = make(config.data, 'render.photoData');
    this.color.value = this.colorTarget.texture;
    this.data.value = this.dataTarget.texture;
    this.reload();
  }

  /** Draws the stand-ins again and fetches the files (first start, tier change, context restored). */
  reload(): void {
    this.standInsDue = true;
    this.loaded = 0;
    for (const layer of this.ready) release(layer);
    this.ready.length = 0;
    const ticket = ++this.ticket;
    void this.fetchAll(ticket);
  }

  private async fetchAll(ticket: number): Promise<void> {
    // One surface at a time: decoding eleven at once would stall a small phone.
    for (let index = 0; index < PHOTO_SURFACES.length; index++) {
      const { name } = PHOTO_SURFACES[index];
      const images = await Promise.all(FILES.map((file) => loadBitmap(`tex/${name}_${file}.jpg`, file === 'diff' ? this.sizes.color : this.sizes.data)));
      const good = images.filter((image): image is ImageBitmap => image !== null);
      if (ticket !== this.ticket || good.length < FILES.length) {
        for (const image of good) image.close();
        if (ticket !== this.ticket) return;
        console.warn(`[render] surface scan "${name}" did not load; keeping the generated one`);
        continue;
      }
      this.ready.push({ index, images: good, textures: [] });
    }
  }

  /** Call once per frame outside any other pass. `gently` while the game is being played. */
  update(renderer: THREE.WebGLRenderer, gently = false): void {
    if (!this.colorTarget || !this.dataTarget) return;
    if (this.standInsDue) {
      this.standInsDue = false;
      PHOTO_SURFACES.forEach((surface, index) => {
        const u = this.triangle.material.uniforms;
        u.uLayer.value = DETAIL_LAYERS.indexOf(STAND_IN[surface.name]);
        (u.uMean.value as THREE.Vector3).fromArray(surface.mean);
        u.uRough.value = surface.rough;
        this.pack(renderer, index, index === PHOTO_SURFACES.length - 1);
      });
      this.version++;
      return;
    }
    const next = this.ready[0];
    if (!next) return;
    // One file per frame while playing; behind a menu or a loading screen a whole surface.
    while (next.textures.length < FILES.length) {
      const texture = bitmapTexture(next.images[next.textures.length], false);
      renderer.initTexture(texture);
      next.textures.push(texture);
      if (gently) return;
    }
    this.ready.shift();
    const u = this.triangle.material.uniforms;
    u.uLayer.value = -1;
    u.tDiff.value = next.textures[0];
    u.tNor.value = next.textures[1];
    u.tArh.value = next.textures[2];
    // Smaller copies are made for all surfaces at once: do it when a few have gathered.
    this.stale++;
    const refresh = !this.ready.length || this.stale >= 4;
    if (refresh) this.stale = 0;
    this.pack(renderer, next.index, refresh);
    u.tDiff.value = u.tNor.value = u.tArh.value = null;
    release(next);
    this.loaded++;
    this.version++;
  }

  private pack(renderer: THREE.WebGLRenderer, index: number, mipmaps: boolean): void {
    const u = this.triangle.material.uniforms;
    const before = renderer.getRenderTarget();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    for (const [target, data] of [[this.colorTarget!, 0], [this.dataTarget!, 1]] as const) {
      u.uData.value = data;
      target.texture.generateMipmaps = mipmaps;
      renderer.setRenderTarget(target, index);
      renderer.render(this.scene, this.camera);
      target.texture.generateMipmaps = true;
    }
    renderer.shadowMap.autoUpdate = shadows;
    renderer.setRenderTarget(before);
  }

  /** Bytes of GPU memory, mip levels included. */
  get memory(): number {
    const layers = PHOTO_SURFACES.length;
    return Math.round((this.sizes.color ** 2 + this.sizes.data ** 2) * 4 * layers * (4 / 3));
  }

  private releaseTargets(): void {
    this.colorTarget?.dispose();
    this.dataTarget?.dispose();
    this.colorTarget = this.dataTarget = null;
    this.color.value = this.data.value = null;
  }

  dispose(): void {
    this.ticket++;
    for (const layer of this.ready) release(layer);
    this.ready.length = 0;
    this.releaseTargets();
    this.triangle.geometry.dispose();
    this.triangle.material.dispose();
  }
}
