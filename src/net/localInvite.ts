/**
 * Local mode: a whole connection description small enough for an easy QR code.
 *
 * A session description is about 500 bytes of text, most of it the same every time. Only what
 * differs is packed (keys, fingerprint, addresses), about 90 to 140 bytes, and written in
 * base 32, which QR codes store compactly and which survives being pasted or read in any case.
 */
import { NetError } from './types';
import { Reader, WireError, Writer } from './wire';

const PREFIX = 'SHK1';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** An invite is only good while the other phone is still waiting for it. */
export const INVITE_MINUTES = 10;

export interface LocalBlob {
  kind: 'offer' | 'answer';
  /** Ties an answer to its invite. */
  id: number;
  /** Minutes since 1970 at which it was made, by the maker's clock. */
  minute: number;
  sdp: string;
}

interface Address {
  /** 0: IPv4, 1: IPv6, 2: an mDNS name standing in for a hidden address. */
  form: 0 | 1 | 2;
  bytes: Uint8Array;
  port: number;
  /** Seen from outside (through STUN) rather than on the local network. */
  outside: boolean;
}

function toText(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let held = 0;
  for (const b of bytes) {
    held = (held << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(held >> bits) & 31];
    }
    held &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(held << (5 - bits)) & 31];
  return out;
}

function toBytes(text: string): Uint8Array | null {
  const out = new Uint8Array(Math.floor((text.length * 5) / 8));
  let bits = 0;
  let held = 0;
  let at = 0;
  for (const c of text) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) return null;
    held = (held << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (held >> bits) & 255;
    }
    held &= (1 << bits) - 1;
  }
  return out;
}

function checksum(bytes: Uint8Array): number {
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619);
  return (h ^ (h >>> 16)) & 0xffff;
}

const field = (sdp: string, name: string) => new RegExp(`^a=${name}:(.+?)\\s*$`, 'm').exec(sdp)?.[1] ?? '';

function readAddress(host: string): Pick<Address, 'form' | 'bytes'> | null {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return { form: 0, bytes: Uint8Array.from(v4.slice(1), Number) };
  const name = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i.exec(host);
  if (name) return { form: 2, bytes: fromHex(name.slice(1).join('')) };
  if (host.includes(':')) {
    const [head, tail] = host.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    if (left.length + right.length > 8 || (tail === undefined && left.length !== 8)) return null;
    const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
    if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
    return { form: 1, bytes: fromHex(groups.map((g) => g.padStart(4, '0')).join('')) };
  }
  return null;
}

function showAddress(form: number, b: Uint8Array): string {
  const hex = (from: number, to: number) => [...b.subarray(from, to)].map((n) => n.toString(16).padStart(2, '0')).join('');
  if (form === 0) return b.join('.');
  if (form === 2) return `${hex(0, 4)}-${hex(4, 6)}-${hex(6, 8)}-${hex(8, 10)}-${hex(10, 16)}.local`;
  return Array.from({ length: 8 }, (_, i) => ((b[i * 2] << 8) | b[i * 2 + 1]).toString(16)).join(':');
}

function fromHex(text: string): Uint8Array {
  return Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16));
}

/** The addresses in a description, best first, without repeats. */
function addresses(sdp: string): Address[] {
  const out: Address[] = [];
  for (const m of sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (host|srflx)/gim)) {
    const a = readAddress(m[1]);
    const port = Number(m[2]);
    if (!a || port < 1 || port > 65_535) continue;
    if (out.some((o) => o.port === port && o.form === a.form && o.bytes.every((b, i) => b === a.bytes[i]))) continue;
    out.push({ ...a, port, outside: m[3].toLowerCase() === 'srflx' });
  }
  // The local network first; a phone rarely has more than two or three that matter.
  return out.sort((a, b) => Number(a.outside) - Number(b.outside) || a.form - b.form).slice(0, 6);
}

/** Does it hold any address that a phone on the same network could reach? */
export function hasLocalAddress(sdp: string): boolean {
  return addresses(sdp).some((a) => !a.outside);
}

export function packInvite(blob: LocalBlob): string {
  const ufrag = field(blob.sdp, 'ice-ufrag');
  const pwd = field(blob.sdp, 'ice-pwd');
  const print = /^a=fingerprint:sha-256 ([0-9A-F:]{95})\s*$/im.exec(blob.sdp)?.[1];
  if (!ufrag || !pwd || !print) throw new NetError('failed', 'description not understood');
  const list = addresses(blob.sdp);
  const w = new Writer(200).u8(blob.kind === 'offer' ? 1 : 2).u32(blob.id).u32(blob.minute).str(ufrag).str(pwd).raw(fromHex(print.replace(/:/g, '')));
  w.u8(list.length);
  for (const a of list) w.u8(a.form | (a.outside ? 4 : 0)).raw(a.bytes).u16(a.port);
  const body = w.done();
  return PREFIX + toText(new Writer(body.length + 2).raw(body).u16(checksum(body)).done());
}

const SAFE = /^[A-Za-z0-9+/_-]{4,256}$/;

export function unpackInvite(text: string): LocalBlob {
  const plain = text.toUpperCase().replace(/[\s-]/g, '');
  const at = plain.indexOf(PREFIX);
  const bytes = at < 0 || plain.length > 1_200 ? null : toBytes(plain.slice(at + PREFIX.length));
  if (!bytes || bytes.length < 50) throw new NetError('badInvite');
  const body = bytes.subarray(0, bytes.length - 2);
  if (((bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1]) !== checksum(body)) throw new NetError('badInvite', 'mistyped or cut off');
  try {
    const r = new Reader(body);
    const kind = r.u8();
    if (kind !== 1 && kind !== 2) throw new WireError('kind');
    const id = r.u32();
    const minute = r.u32();
    const ufrag = r.str(64);
    const pwd = r.str(128);
    // These go into a description that the browser reads line by line.
    if (!SAFE.test(ufrag) || !SAFE.test(pwd)) throw new WireError('credentials');
    const print = [...r.raw(32)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
    const n = r.index(7);
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
      const f = r.index(8);
      const form = f & 3;
      if (form > 2) throw new WireError('address');
      const host = showAddress(form, r.raw(form === 0 ? 4 : 16));
      const port = r.u16();
      const outside = (f & 4) !== 0;
      const priority = (outside ? 100 : 126) * 2 ** 24 + (65_535 - i) * 256 + 255;
      lines.push(`a=candidate:${i + 1} 1 udp ${priority} ${host} ${port} typ ${outside ? 'srflx raddr 0.0.0.0 rport 0' : 'host'}`);
    }
    r.end();
    const sdp = [
      'v=0', `o=- ${id + 1} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines,
      `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${print}`, `a=setup:${kind === 1 ? 'actpass' : 'active'}`,
      'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', '',
    ].join('\r\n');
    return { kind: kind === 1 ? 'offer' : 'answer', id, minute, sdp };
  } catch (error) {
    if (error instanceof WireError) throw new NetError('badInvite', error.message);
    throw error;
  }
}
