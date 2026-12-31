/**
 * The few pieces of signal processing done in JavaScript: the noise the synths
 * draw on, and filters, swells and tones that run round a loop so that the end
 * of a buffer joins its start exactly. Pure.
 */

export type NoiseKind = 'white' | 'pink' | 'brown' | 'crackle';

/** A tiny fixed generator: the noise is the same on every launch. */
export function lehmer(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

export function fillNoise(d: Float32Array, kind: NoiseKind, rate: number, seed: number): Float32Array {
  const r = lehmer(seed);
  if (kind === 'white') {
    for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  } else if (kind === 'pink') {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < d.length; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
  } else if (kind === 'brown') {
    let v = 0;
    for (let i = 0; i < d.length; i++) {
      v = (v + 0.02 * (r() * 2 - 1)) / 1.02;
      d[i] = v * 3.5;
    }
  } else {
    d.fill(0);
    let i = 0;
    while (i < d.length) {
      i += Math.floor(rate * (0.008 + r() * r() * 0.22));
      const length = Math.floor(rate * (0.001 + r() * 0.008));
      const amp = 0.15 + r() * r() * 0.85;
      for (let k = 0; k < length && i + k < d.length; k++) d[i + k] = (r() * 2 - 1) * amp * (1 - k / length);
    }
  }
  return d;
}

export type FilterKind = 'lowpass' | 'highpass' | 'bandpass';

/**
 * A biquad run round a loop: the data is treated as endless repetition, so the
 * filter is first run once to settle and the second pass repeats without a seam.
 * As in Web Audio, Q is in decibels for low- and high-pass and linear for band-pass.
 */
export function filterLoop(data: Float32Array, rate: number, type: FilterKind, freq: number, q: number): Float32Array {
  const w = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * (type === 'bandpass' ? Math.max(0.001, q) : Math.pow(10, q / 20)));
  let b0: number;
  let b1: number;
  let b2: number;
  if (type === 'lowpass') {
    b1 = 1 - cos;
    b0 = b2 = b1 / 2;
  } else if (type === 'highpass') {
    b1 = -(1 + cos);
    b0 = b2 = -b1 / 2;
  } else {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  }
  const a0 = 1 + alpha;
  b0 /= a0;
  b1 /= a0;
  b2 /= a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const out = new Float32Array(data.length);
  const n = data.length;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const x = data[i];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      out[i] = y;
    }
  }
  return out;
}

/** A level that swells and sinks a whole number of times over the loop. */
export function swell(data: Float32Array, cycles: number, depth: number, phase = 0): void {
  const k = (2 * Math.PI * Math.max(1, Math.round(cycles))) / data.length;
  for (let i = 0; i < data.length; i++) data[i] *= 1 + depth * Math.sin(k * i + phase);
}

/** A level that wanders between `1 - depth` and `1 + depth`, `steps` times a loop, and ends where it began. */
export function chatter(data: Float32Array, steps: number, depth: number, seed: number): void {
  const r = lehmer(seed);
  const points = Array.from({ length: Math.max(2, Math.round(steps)) }, () => 1 + (r() * 2 - 1) * depth);
  const span = data.length / points.length;
  for (let i = 0; i < data.length; i++) {
    const at = i / span;
    const n = Math.floor(at);
    const f = at - n;
    data[i] *= points[n % points.length] * (1 - f) + points[(n + 1) % points.length] * f;
  }
}

/**
 * A steady tone with a whole number of cycles in the loop. `harmonics` above 1
 * builds a band-limited sawtooth.
 */
export function toneLoop(length: number, rate: number, freq: number, harmonics = 1): Float32Array {
  const out = new Float32Array(length);
  const cycles = Math.max(1, Math.round((freq * length) / rate));
  // One period of a sine over the whole loop serves every harmonic.
  const sine = new Float32Array(length);
  for (let i = 0; i < length; i++) sine[i] = Math.sin((2 * Math.PI * i) / length);
  for (let h = 1; h <= harmonics && h * cycles < length * 0.45; h++) {
    const step = h * cycles;
    const a = harmonics > 1 ? 0.6366 / h : 1;
    for (let i = 0, at = 0; i < length; i++) {
      out[i] += a * sine[at];
      at += step;
      if (at >= length) at -= length;
    }
  }
  return out;
}

/** Adds `src` into the loop `dst` from `at`; whatever runs past `end` comes round to `loopStart`. */
export function foldInto(dst: Float32Array, src: Float32Array, at: number, loopStart = 0, end = dst.length): void {
  const span = end - loopStart;
  let j = at;
  for (let i = 0; i < src.length; i++) {
    if (j >= end) {
      if (span <= 0) return;
      j = loopStart;
    }
    dst[j++] += src[i];
  }
}
