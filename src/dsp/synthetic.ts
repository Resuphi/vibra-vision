import type { BoundingBox, FrameSequence } from './types';

export interface SyntheticVideoOptions {
  /** Frame width in pixels (must be a multiple of 8, default: 240). */
  width?: number;
  /** Frame height in pixels (must be a multiple of 8, default: 176). */
  height?: number;
  /** Frames per second (default: 60). */
  fps?: number;
  /** Duration in seconds (default: 3). */
  durationSec?: number;
  /** Vibration frequency in Hz (default: 7.0). */
  freqHz?: number;
  /** Horizontal sinusoidal vibration amplitude in pixels (default: 0.5). */
  amplitudePx?: number;
  /** Size of the square vibrating object region in pixels (default: 64). */
  boxSize?: number;
  /** Standard deviation of deterministic Gaussian sensor noise in [0..255] (default: 1.0). */
  noiseStd?: number;
  /** Seed for deterministic PRNG (default: 1337). */
  seed?: number;
}

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 */
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic standard normal generator using Box-Muller transform.
 */
function createGaussianRng(seed: number): () => number {
  const rand = createMulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = rand();
    v = rand();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    const angle = 2.0 * Math.PI * v;
    spare = mag * Math.sin(angle);
    return mag * Math.cos(angle);
  };
}

/**
 * Sample a 2D grayscale Float32Array with bilinear interpolation.
 */
function sampleBilinear(
  buf: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number
): number {
  const cx = Math.max(0, Math.min(w - 1, x));
  const cy = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const row0 = y0 * w;
  const row1 = y1 * w;
  const v00 = buf[row0 + x0];
  const v10 = buf[row0 + x1];
  const v01 = buf[row1 + x0];
  const v11 = buf[row1 + x1];

  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/**
 * Returns the normalized ground-truth bounding box of the vibrating region
 * for a given synthetic video configuration.
 */
export function getSyntheticGroundTruthBbox(
  options?: Pick<SyntheticVideoOptions, 'width' | 'height' | 'boxSize'>
): BoundingBox {
  const width = options?.width ?? 240;
  const height = options?.height ?? 176;
  const boxSize = options?.boxSize ?? 64;
  const boxX = Math.floor((width - boxSize) / 2);
  const boxY = Math.floor((height - boxSize) / 2);
  return {
    x: boxX / width,
    y: boxY / height,
    w: boxSize / width,
    h: boxSize / height,
  };
}

/**
 * Generate a synthetic FrameSequence with:
 * - Static background texture/grid covering >75% of the frame (default ~90%)
 * - A high-contrast vibrating object near the center with sub-pixel bilinear
 *   horizontal sinusoidal displacement
 * - Very light deterministic Gaussian sensor noise
 */
export function generateSyntheticSequence(
  options?: SyntheticVideoOptions
): FrameSequence {
  const width = options?.width ?? 240;
  const height = options?.height ?? 176;
  const fps = options?.fps ?? 60;
  const durationSec = options?.durationSec ?? 3;
  const freqHz = options?.freqHz ?? 7.0;
  const amplitudePx = options?.amplitudePx ?? 0.5;
  const boxSize = options?.boxSize ?? 64;
  const noiseStd = options?.noiseStd ?? 1.0;
  const seed = options?.seed ?? 1337;

  if (width % 8 !== 0 || height % 8 !== 0) {
    throw new Error(`Frame dimensions must be multiples of 8, got ${width}x${height}`);
  }

  const numFrames = Math.round(fps * durationSec);
  const boxX = Math.floor((width - boxSize) / 2);
  const boxY = Math.floor((height - boxSize) / 2);

  // 1. Pre-render static background texture/grid (>75% of frame)
  // Includes multi-scale static vertical/horizontal structure so global projections
  // are anchored by the static scene rather than a small foreground object.
  const background = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const rowBand = Math.sin((2 * Math.PI * y) / 28) * 18;
    const isHGrid = y % 16 < 2;
    for (let x = 0; x < width; x++) {
      const colBand = Math.sin((2 * Math.PI * x) / 32) * 22;
      const isVGrid = x % 16 < 2;
      let val = 72 + colBand + rowBand;
      if (isVGrid || isHGrid) {
        val = 128;
      }
      background[y * width + x] = val;
    }
  }

  // 2. Pre-render high-contrast vibrating object sprite (boxSize x boxSize)
  // Leave a 2px margin inside the sprite so sub-pixel shifts stay cleanly inside the box.
  const rawSprite = new Float32Array(boxSize * boxSize);
  const margin = 2;
  const center = (boxSize - 1) / 2;
  for (let ly = 0; ly < boxSize; ly++) {
    for (let lx = 0; lx < boxSize; lx++) {
      const insideMargin =
        lx >= margin &&
        lx < boxSize - margin &&
        ly >= margin &&
        ly < boxSize - margin;

      if (!insideMargin) {
        rawSprite[ly * boxSize + lx] = 40;
        continue;
      }

      // High-contrast 2D block pattern + concentric ring for strong horizontal edge gradients
      const gx = Math.floor((lx - margin) / 8);
      const gy = Math.floor((ly - margin) / 8);
      const checker = (gx + gy) % 2 === 0;
      const dist = Math.hypot(lx - center, ly - center);
      const ring = dist >= 10 && dist <= 16;

      let val = checker ? 235 : 22;
      if (ring) {
        val = checker ? 35 : 225;
      }
      rawSprite[ly * boxSize + lx] = val;
    }
  }

  // Apply gentle 3x3 optical PSF anti-aliasing ([1,2,1;2,4,2;1,2,1]/16) so edges mimic
  // a real camera lens and respond linearly to ±0.5 px motion without artificial 2nd-harmonic clipping.
  const sprite = new Float32Array(boxSize * boxSize);
  for (let ly = 0; ly < boxSize; ly++) {
    const ym = Math.max(0, ly - 1) * boxSize;
    const y0 = ly * boxSize;
    const yp = Math.min(boxSize - 1, ly + 1) * boxSize;
    for (let lx = 0; lx < boxSize; lx++) {
      const xm = Math.max(0, lx - 1);
      const xp = Math.min(boxSize - 1, lx + 1);
      sprite[y0 + lx] =
        (rawSprite[ym + xm] +
          2 * rawSprite[ym + lx] +
          rawSprite[ym + xp] +
          2 * rawSprite[y0 + xm] +
          4 * rawSprite[y0 + lx] +
          2 * rawSprite[y0 + xp] +
          rawSprite[yp + xm] +
          2 * rawSprite[yp + lx] +
          rawSprite[yp + xp]) *
        0.0625;
    }
  }

  // 3. Render frames with bilinear sub-pixel shift + deterministic Gaussian noise
  const gaussian = createGaussianRng(seed);
  const frames: Uint8ClampedArray[] = new Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const t = f / fps;
    const dx = amplitudePx * Math.sin(2 * Math.PI * freqHz * t);
    const rgba = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y++) {
      const inY = y >= boxY && y < boxY + boxSize;
      const ly = y - boxY;
      const rowOffset = y * width;

      for (let x = 0; x < width; x++) {
        let lum: number;
        if (inY && x >= boxX && x < boxX + boxSize) {
          const lx = x - boxX;
          // Shift object right by +dx by sampling source at (lx - dx, ly)
          lum = sampleBilinear(sprite, boxSize, boxSize, lx - dx, ly);
        } else {
          lum = background[rowOffset + x];
        }

        if (noiseStd > 0) {
          lum += gaussian() * noiseStd;
        }

        const clamped = lum < 0 ? 0 : lum > 255 ? 255 : Math.round(lum);
        const p = (rowOffset + x) * 4;
        rgba[p] = clamped;
        rgba[p + 1] = clamped;
        rgba[p + 2] = clamped;
        rgba[p + 3] = 255;
      }
    }

    frames[f] = rgba;
  }

  return {
    width,
    height,
    fps,
    frames,
  };
}
