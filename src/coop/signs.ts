/**
 * What floats in the scene for the party: a name over each teammate, the ring that fills while
 * someone is helped up, and the marks of the preset pings. All of it is made behind the loading
 * screen. A HUD may replace the names later: see `Signs.names`.
 */
import * as THREE from 'three';
import type { EmoteKind, PingKind, Slot } from '../net';

const PING_SECONDS = 6;
const EMOTE_SECONDS = 3;
/** Pictures instead of words, so they need no translation. */
const PING_SIGNS: Record<PingKind, string> = { thisWay: '➜', help: '✚', wait: '✋', danger: '⚠', gather: '⌂', item: '★' };
const EMOTE_SIGNS: Record<EmoteKind, string> = { nice: '👍', thanks: '🙏', wave: '👋', cheer: '🎉', sorry: '😅', tired: '😮‍💨', dance: '💃', snowball: '❄️' };
const SEGMENTS = 40;

function picture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (g) draw(g);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function sprite(map: THREE.Texture, w: number, h: number): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, fog: false }));
  s.scale.set(w, h, 1);
  s.renderOrder = 20;
  s.visible = false;
  return s;
}

interface Tag {
  name: THREE.Sprite;
  ring: THREE.Mesh;
  emote: THREE.Sprite;
  emoteLeft: number;
}

export class Signs {
  readonly root = new THREE.Group();
  /** False: a HUD draws the names and the emotes itself. */
  names = true;
  private readonly tags = new Map<Slot, Tag>();
  private readonly pings: { sprite: THREE.Sprite; left: number }[] = [];
  private readonly pingMaps = new Map<PingKind, THREE.Texture>();
  private readonly emoteMaps = new Map<EmoteKind, THREE.Texture>();
  private readonly garbage: { dispose(): void }[] = [];

  constructor() {
    this.root.name = 'coop:signs';
    const sign = (text: string) => {
      const map = picture(96, 96, (g) => {
        g.fillStyle = 'rgba(12,20,34,.82)';
        g.beginPath();
        g.arc(48, 48, 44, 0, Math.PI * 2);
        g.fill();
        g.font = '52px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = '#fff';
        g.fillText(text, 48, 52);
      });
      this.garbage.push(map);
      return map;
    };
    for (const kind of Object.keys(PING_SIGNS) as PingKind[]) this.pingMaps.set(kind, sign(PING_SIGNS[kind]));
    for (const kind of Object.keys(EMOTE_SIGNS) as EmoteKind[]) this.emoteMaps.set(kind, sign(EMOTE_SIGNS[kind]));
    for (let i = 0; i < 4; i++) {
      const s = sprite(this.pingMaps.get('thisWay')!, 1.1, 1.1);
      this.pings.push({ sprite: s, left: 0 });
      this.root.add(s);
    }
  }

  add(slot: Slot, name: string, colour: string): void {
    const map = picture(256, 72, (g) => {
      g.font = '600 30px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 6;
      g.strokeStyle = 'rgba(8,14,24,.85)';
      g.strokeText(name, 128, 24, 244);
      g.fillStyle = '#fff';
      g.fillText(name, 128, 24, 244);
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(114, 48);
      g.lineTo(142, 48);
      g.lineTo(128, 66);
      g.fill();
      g.stroke();
    });
    const geometry = new THREE.RingGeometry(0.62, 0.8, SEGMENTS, 1, Math.PI / 2, -Math.PI * 2);
    const material = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const ring = new THREE.Mesh(geometry, material);
    ring.renderOrder = 19;
    ring.visible = false;
    const tag: Tag = { name: sprite(map, 1.75, 0.49), ring, emote: sprite(this.emoteMaps.get('nice')!, 0.7, 0.7), emoteLeft: 0 };
    this.garbage.push(map, geometry, material, tag.name.material, tag.emote.material);
    this.tags.set(slot, tag);
    this.root.add(tag.name, ring, tag.emote);
  }

  /** `fresh` false dims the name: nothing has been heard from them for a while. */
  show(slot: Slot, at: THREE.Vector3, down: boolean, revive: number, fresh: boolean, own: boolean, camera: THREE.Camera): void {
    const tag = this.tags.get(slot);
    if (!tag) return;
    const top = at.y + (down ? 1.25 : 2.25);
    tag.name.visible = this.names && !own;
    tag.name.position.set(at.x, top, at.z);
    tag.name.material.opacity = fresh ? 1 : 0.35;
    tag.emote.visible = this.names && !own && tag.emoteLeft > 0;
    tag.emote.position.set(at.x, top + 0.55, at.z);
    tag.ring.visible = down && revive > 0;
    if (!tag.ring.visible) return;
    tag.ring.position.set(at.x, at.y + 0.75, at.z);
    tag.ring.quaternion.copy(camera.quaternion);
    tag.ring.geometry.setDrawRange(0, Math.ceil(Math.min(1, revive) * SEGMENTS) * 6);
  }

  hide(slot: Slot): void {
    const tag = this.tags.get(slot);
    if (tag) tag.name.visible = tag.ring.visible = tag.emote.visible = false;
  }

  /** How many pings stand on the mountain now. */
  get pinging(): number {
    return this.pings.filter((p) => p.left > 0).length;
  }

  ping(kind: PingKind, x: number, y: number, z: number, colour: string): void {
    const p = this.pings.reduce((a, b) => (b.left < a.left ? b : a));
    p.left = PING_SECONDS;
    p.sprite.material.map = this.pingMaps.get(kind)!;
    p.sprite.material.color.set(colour);
    p.sprite.position.set(x, y + 1.6, z);
  }

  emote(slot: Slot, kind: EmoteKind): void {
    const tag = this.tags.get(slot);
    if (!tag) return;
    tag.emoteLeft = EMOTE_SECONDS;
    tag.emote.material.map = this.emoteMaps.get(kind)!;
  }

  /** True while a gesture is still going on. */
  gesturing(slot: Slot): boolean {
    return (this.tags.get(slot)?.emoteLeft ?? 0) > 0;
  }

  update(dt: number): void {
    for (const tag of this.tags.values()) tag.emoteLeft = Math.max(0, tag.emoteLeft - dt);
    for (const p of this.pings) {
      p.left = Math.max(0, p.left - dt);
      p.sprite.visible = p.left > 0;
      p.sprite.material.opacity = Math.min(1, p.left * 2);
    }
  }

  /** Everything is drawn once behind the loading screen, or the first ping would stall a phone. */
  reveal(on: boolean): void {
    for (const o of this.root.children) {
      o.visible = on;
      o.frustumCulled = !on;
    }
  }

  dispose(): void {
    for (const p of this.pings) p.sprite.material.dispose();
    for (const thing of this.garbage) thing.dispose();
    this.tags.clear();
    this.root.removeFromParent();
  }
}
