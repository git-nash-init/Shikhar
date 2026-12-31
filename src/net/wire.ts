/** Bounds-checked reading and writing of small binary messages. */

/** Thrown for anything wrong in data that came from another player. */
export class WireError extends Error {}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class Writer {
  private bytes: Uint8Array<ArrayBuffer>;
  private view: DataView;
  length = 0;

  constructor(capacity = 256) {
    this.bytes = new Uint8Array(capacity);
    this.view = new DataView(this.bytes.buffer);
  }

  reset(): this {
    this.length = 0;
    return this;
  }

  private room(n: number): number {
    const at = this.length;
    if (at + n > this.bytes.length) {
      const grown = new Uint8Array(Math.max(this.bytes.length * 2, at + n));
      grown.set(this.bytes);
      this.bytes = grown;
      this.view = new DataView(grown.buffer);
    }
    this.length = at + n;
    return at;
  }

  u8(value: number): this {
    const at = this.room(1);
    this.view.setUint8(at, clampInt(value, 0, 0xff));
    return this;
  }
  i8(value: number): this {
    const at = this.room(1);
    this.view.setInt8(at, clampInt(value, -128, 127));
    return this;
  }
  u16(value: number): this {
    const at = this.room(2);
    this.view.setUint16(at, clampInt(value, 0, 0xffff));
    return this;
  }
  i16(value: number): this {
    const at = this.room(2);
    this.view.setInt16(at, clampInt(value, -32768, 32767));
    return this;
  }
  u32(value: number): this {
    const at = this.room(4);
    this.view.setUint32(at, clampInt(value, 0, 0xffffffff));
    return this;
  }
  raw(data: Uint8Array): this {
    // Making room may replace the buffer, so it has to come first.
    const at = this.room(data.length);
    this.bytes.set(data, at);
    return this;
  }
  /** Length-prefixed UTF-8, at most 255 bytes. */
  str(text: string): this {
    const data = encoder.encode(text);
    if (data.length > 255) throw new RangeError('text too long');
    return this.u8(data.length).raw(data);
  }
  /** Overwrites a byte written earlier (counts that are known only at the end). */
  patch8(at: number, value: number): void {
    this.view.setUint8(at, value);
  }
  /** A copy of what was written. */
  done(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, this.length);
  }
}

/** Not-a-number and infinities become the lower bound: nothing invalid is ever sent. */
function clampInt(value: number, min: number, max: number): number {
  const n = Math.round(value);
  return n >= min ? (n > max ? max : n) : min;
}

export class Reader {
  private readonly view: DataView;
  at = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get left(): number {
    return this.bytes.length - this.at;
  }

  private take(n: number): number {
    const at = this.at;
    if (n > this.left) throw new WireError('truncated');
    this.at = at + n;
    return at;
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  i8(): number {
    return this.view.getInt8(this.take(1));
  }
  u16(): number {
    return this.view.getUint16(this.take(2));
  }
  i16(): number {
    return this.view.getInt16(this.take(2));
  }
  u32(): number {
    return this.view.getUint32(this.take(4));
  }
  raw(n: number): Uint8Array {
    const at = this.take(n);
    return this.bytes.subarray(at, at + n);
  }
  str(maxBytes: number): string {
    const n = this.u8();
    if (n > maxBytes) throw new WireError('text too long');
    try {
      return decoder.decode(this.raw(n));
    } catch (error) {
      if (error instanceof WireError) throw error;
      throw new WireError('bad text');
    }
  }
  /** Every message must be used up exactly. */
  end(): void {
    if (this.left !== 0) throw new WireError('trailing bytes');
  }
  /** An index into a list of `count` things. */
  index(count: number): number {
    const i = this.u8();
    if (i >= count) throw new WireError('index out of range');
    return i;
  }
}

/** Is sequence number `a` after `b`, with 16-bit wrap-around? */
export function after16(a: number, b: number): boolean {
  const d = (a - b) & 0xffff;
  return d !== 0 && d < 0x8000;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(data: Uint8Array): string {
  let out = '';
  for (let i = 0; i < data.length; i += 3) {
    const n = (data[i] << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0);
    out += BASE64[n >> 18] + BASE64[(n >> 12) & 63];
    out += i + 1 < data.length ? BASE64[(n >> 6) & 63] : '=';
    out += i + 2 < data.length ? BASE64[n & 63] : '=';
  }
  return out;
}

export function fromBase64(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let at = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    for (let k = 0; k < 4; k++) n = (n << 6) | Math.max(0, BASE64.indexOf(text[i + k]));
    for (const byte of [n >> 16, (n >> 8) & 255, n & 255]) if (at < out.length) out[at++] = byte;
  }
  return out;
}
