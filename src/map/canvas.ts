export type Ctx2D = CanvasRenderingContext2D;

export interface Picture {
  canvas: HTMLCanvasElement;
  g: Ctx2D;
}

export function newCanvas(width: number, height: number): Picture {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const g = canvas.getContext('2d');
  if (!g) throw new Error('[map] no 2D canvas');
  return { canvas, g };
}

/** Phones with a small canvas budget give it back at once. */
export function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
}

/** Sharper than 2 costs memory and shows nothing at this size. */
export const pixelRatio = (): number => Math.min(2, Math.max(1, window.devicePixelRatio || 1));
