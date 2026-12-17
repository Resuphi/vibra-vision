import {
  createBandpassFilter,
  createFilterWorkspace,
  filtfiltBandpass,
} from './filter';
import {
  buildLaplacianPyramid,
  collapseLaplacianPyramid,
  type LaplacianPyramid,
} from './pyramid';
import { stabilizeFrames } from './stabilize';
import type { BandpassOptions, FrameSequence } from './types';

export type MagnifyMethod = 'phase' | 'euler';

export type ProgressCallback = (stage: string, percent: number) => void;

export interface MagnifyOptions extends BandpassOptions {
  /** Motion magnification algorithm: Riesz phase-based or classical Eulerian (default: 'phase'). */
  method?: MagnifyMethod;
  /** Amplification factor alpha (default: 20). */
  alpha?: number;
  /** Laplacian pyramid depth: 3 or 4 levels (default: 4). */
  pyramidLevels?: 3 | 4;
  /** Apply global camera stabilization to luminance channel before magnification (default: false). */
  stabilize?: boolean;
  /** Optional progress callback receiving stage name and completion percentage [0, 100]. */
  onProgress?: ProgressCallback;
}

export interface MagnifyResult {
  sequence: FrameSequence;
  method: MagnifyMethod;
  alpha: number;
  processingTimeMs: number;
}

interface YCbCrPlanes {
  y: Float32Array;
  cb: Float32Array;
  cr: Float32Array;
}

/**
 * Convert an RGBA frame buffer into full-range BT.601 YCbCr Float32Array planes.
 */
function rgbaToYCbCr(rgba: Uint8ClampedArray, pixelCount: number): YCbCrPlanes {
  const y = new Float32Array(pixelCount);
  const cb = new Float32Array(pixelCount);
  const cr = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];

    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
  }

  return { y, cb, cr };
}

/**
 * Reconstruct an RGBA frame from magnified luminance (alignedW x alignedH)
 * and original full-resolution Cb, Cr planes.
 */
function yCbCrToRgba(
  yAligned: Float32Array,
  alignedW: number,
  alignedH: number,
  origY: Float32Array,
  cb: Float32Array,
  cr: Float32Array,
  width: number,
  height: number
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const sameSize = alignedW === width && alignedH === height;

  for (let row = 0; row < height; row++) {
    const rowOff = row * width;
    const alignedRowOff = row * alignedW;
    const insideH = row < alignedH;

    for (let col = 0; col < width; col++) {
      const idx = rowOff + col;
      const yVal =
        sameSize || (insideH && col < alignedW)
          ? yAligned[alignedRowOff + col]
          : origY[idx];

      const cbShift = cb[idx] - 128;
      const crShift = cr[idx] - 128;

      const r = yVal + 1.402 * crShift;
      const g = yVal - 0.344136 * cbShift - 0.714136 * crShift;
      const b = yVal + 1.772 * cbShift;

      const p = idx * 4;
      rgba[p] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
      rgba[p + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
      rgba[p + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
      rgba[p + 3] = 255;
    }
  }

  return rgba;
}

/**
 * 1st-order approximate Riesz transform using 3-tap odd-symmetric kernels
 * ([-0.5, 0, 0.5] horizontally and vertically; Wadhwa et al., ICCP 2014).
 */
function computeRieszComponents(
  band: Float32Array,
  width: number,
  height: number,
  rxOut: Float32Array,
  ryOut: Float32Array
): void {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const rowUp = (y > 0 ? y - 1 : 0) * width;
    const rowDn = (y < height - 1 ? y + 1 : height - 1) * width;

    for (let x = 0; x < width; x++) {
      const xL = x > 0 ? x - 1 : 0;
      const xR = x < width - 1 ? x + 1 : width - 1;
      const idx = row + x;

      rxOut[idx] = 0.5 * (band[row + xR] - band[row + xL]);
      ryOut[idx] = 0.5 * (band[rowDn + x] - band[rowUp + x]);
    }
  }
}

/**
 * 3x3 Gaussian blur ([1,2,1; 2,4,2; 1,2,1] / 16) with clamped borders.
 */
function blur3x3Into(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number
): void {
  for (let y = 0; y < height; y++) {
    const ym = (y > 0 ? y - 1 : 0) * width;
    const y0 = y * width;
    const yp = (y < height - 1 ? y + 1 : height - 1) * width;

    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;

      dst[y0 + x] =
        (src[ym + xm] +
          2 * src[ym + x] +
          src[ym + xp] +
          2 * src[y0 + xm] +
          4 * src[y0 + x] +
          2 * src[y0 + xp] +
          src[yp + xm] +
          2 * src[yp + x] +
          src[yp + xp]) *
        0.0625;
    }
  }
}

/**
 * Classical Eulerian linear motion magnification on Laplacian pyramid bands
 * (Wu et al., SIGGRAPH 2012).
 */
function applyEulerianMagnification(
  pyramids: LaplacianPyramid[],
  fps: number,
  alpha: number,
  options: BandpassOptions,
  onProgress?: ProgressCallback
): void {
  const numFrames = pyramids.length;
  const numBands = pyramids[0].bands.length;
  const bpFilter = createBandpassFilter(fps, options);
  const workspace = createFilterWorkspace(numFrames);
  const series = new Float32Array(numFrames);
  const filtered = new Float32Array(numFrames);

  for (let l = 0; l < numBands; l++) {
    const bandW = pyramids[0].bands[l].width;
    const bandH = pyramids[0].bands[l].height;
    const n = bandW * bandH;

    // Spatial wavelength attenuation: finer bands use lower effective gain
    // to prevent Taylor approximation overshoot while medium bands carry full gain.
    const levelWeight =
      numBands > 1 ? 0.25 + 0.75 * (l / (numBands - 1)) : 1.0;
    const gain = alpha * levelWeight;
    const maxDelta = 96;

    for (let p = 0; p < n; p++) {
      for (let t = 0; t < numFrames; t++) {
        series[t] = pyramids[t].bands[l].data[p];
      }

      filtfiltBandpass(series, bpFilter, filtered, workspace);

      for (let t = 0; t < numFrames; t++) {
        const rawDelta = gain * filtered[t];
        const softDelta = maxDelta * Math.tanh(rawDelta / maxDelta);
        pyramids[t].bands[l].data[p] += softDelta;
      }
    }

    onProgress?.(
      'Hareket Büyütülüyor',
      Math.round(25 + ((l + 1) / numBands) * 55)
    );
  }
}

/**
 * Phase-based Riesz pyramid motion magnification (Wadhwa et al., ICCP 2014).
 * Extracts quaternionic phase (phi * cos(theta), phi * sin(theta)) via
 * frame-to-frame quaternionic conjugate differences, bandpass-filters in time,
 * applies amplitude-weighted spatial smoothing + soft damping, and synthesizes
 * the phase-shifted Laplacian bands.
 */
function applyRieszPhaseMagnification(
  pyramids: LaplacianPyramid[],
  fps: number,
  alpha: number,
  options: BandpassOptions,
  onProgress?: ProgressCallback
): void {
  const numFrames = pyramids.length;
  const numBands = pyramids[0].bands.length;
  const bpFilter = createBandpassFilter(fps, options);
  const workspace = createFilterWorkspace(numFrames);
  const eps = 1e-6;

  for (let l = 0; l < numBands; l++) {
    const bandW = pyramids[0].bands[l].width;
    const bandH = pyramids[0].bands[l].height;
    const n = bandW * bandH;

    // Pixel-major layout [p * numFrames + t] for cache-contiguous temporal filtering
    const phaseCos = new Float32Array(n * numFrames);
    const phaseSin = new Float32Array(n * numFrames);

    let prevI = pyramids[0].bands[l].data;
    let prevRx = new Float32Array(n);
    let prevRy = new Float32Array(n);
    computeRieszComponents(prevI, bandW, bandH, prevRx, prevRy);

    let curRx = new Float32Array(n);
    let curRy = new Float32Array(n);

    // 1. Unwrapped quaternionic phase accumulation via q_t * conj(q_{t-1})
    for (let t = 1; t < numFrames; t++) {
      const curI = pyramids[t].bands[l].data;
      computeRieszComponents(curI, bandW, bandH, curRx, curRy);

      for (let p = 0; p < n; p++) {
        const it = curI[p];
        const rxt = curRx[p];
        const ryt = curRy[p];

        const ip = prevI[p];
        const rxp = prevRx[p];
        const ryp = prevRy[p];

        const real = it * ip + rxt * rxp + ryt * ryp;
        const imagX = rxt * ip - it * rxp;
        const imagY = ryt * ip - it * ryp;
        const imagNorm = Math.hypot(imagX, imagY);

        let dqX = 0;
        let dqY = 0;
        if (imagNorm > eps) {
          const dPhi = Math.atan2(imagNorm, real);
          const invNorm = dPhi / imagNorm;
          dqX = imagX * invNorm;
          dqY = imagY * invNorm;
        }

        const base = p * numFrames + t;
        phaseCos[base] = phaseCos[base - 1] + dqX;
        phaseSin[base] = phaseSin[base - 1] + dqY;
      }

      prevI = curI;
      const tmpRx = prevRx;
      prevRx = curRx;
      curRx = tmpRx;
      const tmpRy = prevRy;
      prevRy = curRy;
      curRy = tmpRy;
    }

    // 2. Temporal Butterworth zero-phase bandpass filtering of quaternionic phase
    for (let p = 0; p < n; p++) {
      const start = p * numFrames;
      const end = start + numFrames;
      const cosView = phaseCos.subarray(start, end);
      const sinView = phaseSin.subarray(start, end);

      filtfiltBandpass(cosView, bpFilter, cosView, workspace);
      filtfiltBandpass(sinView, bpFilter, sinView, workspace);
    }

    // 3. Amplitude-weighted spatial smoothing, soft damping, and phase-shifted synthesis
    const amp = new Float32Array(n);
    const weightedX = new Float32Array(n);
    const weightedY = new Float32Array(n);
    const smoothNumX = new Float32Array(n);
    const smoothNumY = new Float32Array(n);
    const smoothDen = new Float32Array(n);

    // Smooth upper cap per spatial level to prevent phase wrap-around past pi
    const maxPhase =
      numBands > 1 ? 2.2 + 0.6 * (l / (numBands - 1)) : 2.5;

    for (let t = 0; t < numFrames; t++) {
      const bandData = pyramids[t].bands[l].data;
      computeRieszComponents(bandData, bandW, bandH, curRx, curRy);

      let ampSum = 0;
      for (let p = 0; p < n; p++) {
        const iv = bandData[p];
        const rx = curRx[p];
        const ry = curRy[p];
        const a = Math.sqrt(iv * iv + rx * rx + ry * ry + eps);
        amp[p] = a;
        ampSum += a;

        const idx = p * numFrames + t;
        weightedX[p] = phaseCos[idx] * a;
        weightedY[p] = phaseSin[idx] * a;
      }

      const meanAmp = ampSum / n;
      const dampKnee = Math.max(2.0, meanAmp * 0.25);
      const dampKneeSq = dampKnee * dampKnee;

      blur3x3Into(weightedX, smoothNumX, bandW, bandH);
      blur3x3Into(weightedY, smoothNumY, bandW, bandH);
      blur3x3Into(amp, smoothDen, bandW, bandH);

      for (let p = 0; p < n; p++) {
        const a = amp[p];
        const aSq = a * a;
        const damp = aSq / (aSq + dampKneeSq);
        const invDen = 1 / (smoothDen[p] + eps);

        const dx = alpha * damp * smoothNumX[p] * invDen;
        const dy = alpha * damp * smoothNumY[p] * invDen;
        const deltaMag = Math.hypot(dx, dy);

        if (deltaMag > eps) {
          const effDelta = maxPhase * Math.tanh(deltaMag / maxPhase);
          const ux = dx / deltaMag;
          const uy = dy / deltaMag;
          const cosD = Math.cos(effDelta);
          const sinD = Math.sin(effDelta);

          bandData[p] =
            bandData[p] * cosD - sinD * (ux * curRx[p] + uy * curRy[p]);
        }
      }
    }

    onProgress?.(
      'Hareket Büyütülüyor',
      Math.round(25 + ((l + 1) / numBands) * 55)
    );
  }
}

/**
 * Magnify subtle temporal motions in a FrameSequence using either
 * Riesz phase-based magnification ('phase') or classical Eulerian magnification ('euler').
 */
export function magnifyMotion(
  sequence: FrameSequence,
  options?: MagnifyOptions
): MagnifyResult {
  const startTime = performance.now();
  const method: MagnifyMethod = options?.method ?? 'phase';
  const alpha = options?.alpha ?? 20;
  const pyramidLevels: 3 | 4 = options?.pyramidLevels ?? 4;
  const onProgress = options?.onProgress;

  const { width, height, fps, frames } = sequence;
  const numFrames = frames.length;
  const pixelCount = width * height;

  if (numFrames < 8 || pixelCount === 0 || alpha <= 0) {
    return {
      sequence: {
        width,
        height,
        fps,
        frames: frames.map((f) => new Uint8ClampedArray(f)),
      },
      method,
      alpha,
      processingTimeMs: performance.now() - startTime,
    };
  }

  onProgress?.('Hareket Büyütülüyor', 5);

  // 1. Convert RGB -> YCbCr
  let yPlanes: Float32Array[] = new Array(numFrames);
  const cbPlanes: Float32Array[] = new Array(numFrames);
  const crPlanes: Float32Array[] = new Array(numFrames);

  for (let t = 0; t < numFrames; t++) {
    const planes = rgbaToYCbCr(frames[t], pixelCount);
    yPlanes[t] = planes.y;
    cbPlanes[t] = planes.cb;
    crPlanes[t] = planes.cr;
  }

  if (options?.stabilize) {
    yPlanes = stabilizeFrames(yPlanes, width, height);
  }

  // 2. Build Laplacian pyramids on Y channel
  const pyramids: LaplacianPyramid[] = new Array(numFrames);
  for (let t = 0; t < numFrames; t++) {
    pyramids[t] = buildLaplacianPyramid(yPlanes[t], width, height, pyramidLevels);
  }

  onProgress?.('Hareket Büyütülüyor', 25);

  // 3. Temporally magnify spatial pyramid bands
  const bpOpts: BandpassOptions = {
    lowHz: options?.lowHz,
    highHz: options?.highHz,
  };

  if (method === 'euler') {
    applyEulerianMagnification(pyramids, fps, alpha, bpOpts, onProgress);
  } else {
    applyRieszPhaseMagnification(pyramids, fps, alpha, bpOpts, onProgress);
  }

  // 4. Collapse Laplacian pyramids and reconstruct RGB with original Cb, Cr
  const outFrames: Uint8ClampedArray[] = new Array(numFrames);
  for (let t = 0; t < numFrames; t++) {
    const collapsed = collapseLaplacianPyramid(pyramids[t]);
    outFrames[t] = yCbCrToRgba(
      collapsed.data,
      collapsed.width,
      collapsed.height,
      yPlanes[t],
      cbPlanes[t],
      crPlanes[t],
      width,
      height
    );
  }

  onProgress?.('Hareket Büyütülüyor', 100);

  return {
    sequence: {
      width,
      height,
      fps,
      frames: outFrames,
    },
    method,
    alpha,
    processingTimeMs: performance.now() - startTime,
  };
}
