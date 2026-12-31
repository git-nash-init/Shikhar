/** QR codes for local mode. Both libraries are fetched only when a code is shown or scanned. */

/** The code as rows of dark (true) and light squares, with the quiet border it needs. */
export async function qrMatrix(text: string): Promise<boolean[][]> {
  const { encode } = await import('uqr');
  return encode(text, { ecc: 'M', border: 3 }).data;
}

/** Draws a code on a canvas, sharp at any size. */
export async function drawQr(canvas: HTMLCanvasElement, text: string, size = 360): Promise<void> {
  const rows = await qrMatrix(text);
  const g = canvas.getContext('2d');
  if (!g) return;
  const cell = Math.max(1, Math.floor(size / rows.length));
  canvas.width = canvas.height = cell * rows.length;
  // Always dark on light: many scanners cannot read the reverse.
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#101418';
  rows.forEach((row, y) => row.forEach((dark, x) => dark && g.fillRect(x * cell, y * cell, cell, cell)));
}

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

export interface QrScanner {
  /** The text of the first code for which `wanted` says yes. Rejects when stopped or when there is no camera. */
  readonly found: Promise<string>;
  stop(): void;
}

/**
 * Scans with the back camera, shown in `video`. Asks for the camera permission. Rejects with
 * the browser's own error ('NotAllowedError', 'NotFoundError') so the caller can offer pasting.
 */
export function scanQr(video: HTMLVideoElement, wanted: (text: string) => boolean): QrScanner {
  let stream: MediaStream | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let give!: (text: string) => void;
  let fail!: (error: unknown) => void;
  const found = new Promise<string>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    for (const track of stream?.getTracks() ?? []) track.stop();
    video.srcObject = null;
    fail(new DOMException('stopped', 'AbortError'));
  };
  const run = async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('no camera', 'NotFoundError');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 } } });
    if (stopped) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    video.srcObject = stream;
    video.playsInline = true;
    video.muted = true;
    await video.play();
    const read = await reader();
    const look = async () => {
      if (stopped) return;
      const text = video.readyState >= 2 ? await read(video).catch(() => null) : null;
      if (stopped) return;
      if (text && wanted(text)) {
        give(text);
        stop();
      } else timer = setTimeout(() => void look(), 160);
    };
    await look();
  };
  run().catch((error) => {
    fail(error);
    stop();
  });
  return { found, stop };
}

/** The phone's own detector where there is one, a small library everywhere else. */
async function reader(): Promise<(video: HTMLVideoElement) => Promise<string | null>> {
  const Native = (globalThis as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?(): Promise<string[]> } }).BarcodeDetector;
  try {
    if (Native && (await Native.getSupportedFormats?.())?.includes('qr_code')) {
      const detector = new Native({ formats: ['qr_code'] });
      return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
    }
  } catch {
    // Present but not working (common in WebViews): use the library.
  }
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    if (!g || !video.videoWidth) return null;
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    g.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = g.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}
