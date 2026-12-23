import { computeFftSpectrum } from './fft';
import {
  createBandpassFilter,
  createFilterWorkspace,
  filtfiltBandpass,
} from './filter';
import { stabilizeFrames } from './stabilize';
import type {
  AnalysisResult,
  AnalyzeOptions,
  BoundingBox,
  FrameSequence,
} from './types';

/**
 * Convert an RGBA frame buffer to luminance Float32Array (Y = 0.299R + 0.587G + 0.114B).
 */
function rgbaToLuminance(rgba: Uint8ClampedArray, pixelCount: number): Float32Array {
  const yBuf = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    yBuf[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }
  return yBuf;
}

/**
 * 3x3 Gaussian-like smoothing ([1,2,1; 2,4,2; 1,2,1] / 16) with clamped borders.
 */
function smooth3x3(src: Float32Array, width: number, height: number): Float32Array {
  const dst = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    const rowM = ym * width;
    const row0 = y * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;

      const sum =
        src[rowM + xm] +
        2 * src[rowM + x] +
        src[rowM + xp] +
        2 * src[row0 + xm] +
        4 * src[row0 + x] +
        2 * src[row0 + xp] +
        src[rowP + xm] +
        2 * src[rowP + x] +
        src[rowP + xp];

      dst[row0 + x] = sum * 0.0625;
    }
  }
  return dst;
}

/**
 * Separable binary morphological dilation with square kernel of given radius.
 */
function dilateBinary(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const temp = new Uint8Array(width * height);
  const dst = new Uint8Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      let hit = 0;
      for (let kx = x0; kx <= x1; kx++) {
        if (src[row + kx]) {
          hit = 1;
          break;
        }
      }
      temp[row + x] = hit;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let hit = 0;
      for (let ky = y0; ky <= y1; ky++) {
        if (temp[ky * width + x]) {
          hit = 1;
          break;
        }
      }
      dst[row + x] = hit;
    }
  }

  return dst;
}

/**
 * Separable binary morphological erosion with square kernel of given radius.
 */
function erodeBinary(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const temp = new Uint8Array(width * height);
  const dst = new Uint8Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      let all = 1;
      for (let kx = x0; kx <= x1; kx++) {
        if (!src[row + kx]) {
          all = 0;
          break;
        }
      }
      temp[row + x] = all;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let all = 1;
      for (let ky = y0; ky <= y1; ky++) {
        if (!temp[ky * width + x]) {
          all = 0;
          break;
        }
      }
      dst[row + x] = all;
    }
  }

  return dst;
}

interface ComponentBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  totalEnergy: number;
  area: number;
}

/**
 * 8-connected components labeling on a binary mask; returns the bounding box
 * of the component with the highest cumulative energy.
 */
function findHighestEnergyComponent(
  mask: Uint8Array,
  energyMap: Float32Array,
  width: number,
  height: number
): ComponentBox | null {
  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let best: ComponentBox | null = null;

  for (let startIdx = 0; startIdx < totalPixels; startIdx++) {
    if (!mask[startIdx] || visited[startIdx]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let totalEnergy = 0;
    let area = 0;

    while (head < tail) {
      const idx = queue[head++];
      const y = (idx / width) | 0;
      const x = idx - y * width;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      totalEnergy += energyMap[idx];
      area++;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const nIdx = nRow + nx;
          if (mask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (!best || totalEnergy > best.totalEnergy) {
      best = { minX, maxX, minY, maxY, totalEnergy, area };
    }
  }

  return best;
}

/**
 * Automatically detect the vibrating region in a FrameSequence, extract its
 * energy-weighted temporal signal, and estimate dominant frequency, RPM, and SNR.
 */
export function analyzeVibration(
  sequence: FrameSequence,
  options?: AnalyzeOptions
): AnalysisResult {
  const startTime = performance.now();
  const { width, height, fps, frames } = sequence;
  const numFrames = frames.length;
  const pixelCount = width * height;
  const nyquistHz = fps / 2;

  if (numFrames < 8 || pixelCount === 0) {
    return {
      hasVibration: false,
      dominantFreqHz: 0,
      rpm: 0,
      snrDb: 0,
      fps,
      nyquistHz,
      autoBbox: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      energyMap: new Float32Array(pixelCount),
      timeSignal: [],
      fftFreqs: [],
      fftMagnitudes: [],
      processingTimeMs: performance.now() - startTime,
    };
  }

  // a) Convert RGBA frames to luminance Float32Array[], optionally stabilize
  let lumaFrames: Float32Array[] = new Array(numFrames);
  for (let t = 0; t < numFrames; t++) {
    lumaFrames[t] = rgbaToLuminance(frames[t], pixelCount);
  }
  if (options?.stabilize) {
    lumaFrames = stabilizeFrames(lumaFrames, width, height);
  }

  // b) Bandpass-filter each pixel's time series and compute pixel-wise RMS energy map
  const bpFilter = createBandpassFilter(fps, options);
  const workspace = createFilterWorkspace(numFrames);
  const rawSeries = new Float32Array(numFrames);
  const filteredSeries = new Float32Array(numFrames);
  const energyMap = new Float32Array(pixelCount);

  for (let p = 0; p < pixelCount; p++) {
    for (let t = 0; t < numFrames; t++) {
      rawSeries[t] = lumaFrames[t][p];
    }
    filtfiltBandpass(rawSeries, bpFilter, filteredSeries, workspace);

    let sumSq = 0;
    for (let t = 0; t < numFrames; t++) {
      const v = filteredSeries[t];
      sumSq += v * v;
    }
    energyMap[p] = Math.sqrt(sumSq / numFrames);
  }

  // c) 3x3 smoothing -> adaptive/percentile thresholding -> morphological closing -> connected components
  const smoothed = smooth3x3(energyMap, width, height);

  const sorted = Float32Array.from(smoothed).sort();
  const medianEnergy = sorted[Math.floor(pixelCount * 0.5)];
  const maxEnergy = sorted[pixelCount - 1];

  const absDevs = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    absDevs[i] = Math.abs(smoothed[i] - medianEnergy);
  }
  absDevs.sort();
  const mad = absDevs[Math.floor(pixelCount * 0.5)];
  const robustSigma = 1.4826 * mad;

  const threshold = Math.max(
    medianEnergy + 3.5 * robustSigma,
    medianEnergy + 0.2 * (maxEnergy - medianEnergy)
  );

  const mask = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    mask[i] = smoothed[i] >= threshold ? 1 : 0;
  }

  // Morphological closing (dilate -> erode) bridges internal gaps between vibrating edges
  const closeRadius = Math.max(2, Math.min(4, Math.round(Math.min(width, height) / 48)));
  const dilated = dilateBinary(mask, width, height, closeRadius);
  const closed = erodeBinary(dilated, width, height, closeRadius);

  const bestComponent = findHighestEnergyComponent(closed, energyMap, width, height);

  let minX = Math.floor(width * 0.25);
  let maxX = Math.floor(width * 0.75) - 1;
  let minY = Math.floor(height * 0.25);
  let maxY = Math.floor(height * 0.75) - 1;

  if (bestComponent) {
    minX = bestComponent.minX;
    maxX = bestComponent.maxX;
    minY = bestComponent.minY;
    maxY = bestComponent.maxY;
  }

  const autoBbox: BoundingBox = {
    x: minX / width,
    y: minY / height,
    w: (maxX - minX + 1) / width,
    h: (maxY - minY + 1) / height,
  };

  // d) Extract polarity-aligned, energy-weighted temporal signal inside autoBbox
  let refIdx = minY * width + minX;
  let refPeakEnergy = -1;
  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const idx = row + x;
      if (energyMap[idx] > refPeakEnergy) {
        refPeakEnergy = energyMap[idx];
        refIdx = idx;
      }
    }
  }

  const refSignal = new Float32Array(numFrames);
  for (let t = 0; t < numFrames; t++) {
    rawSeries[t] = lumaFrames[t][refIdx];
  }
  filtfiltBandpass(rawSeries, bpFilter, refSignal, workspace);

  const weightedAcc = new Float32Array(numFrames);
  let weightSum = 0;
  const minPixelWeight = refPeakEnergy * 0.1;

  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const idx = row + x;
      const w = energyMap[idx];
      if (w <= minPixelWeight) continue;

      for (let t = 0; t < numFrames; t++) {
        rawSeries[t] = lumaFrames[t][idx];
      }
      filtfiltBandpass(rawSeries, bpFilter, filteredSeries, workspace);

      // Align phase polarity with the peak-energy reference pixel so opposite
      // edges of a vibrating object sum constructively instead of canceling out.
      let dot = 0;
      for (let t = 0; t < numFrames; t++) {
        dot += filteredSeries[t] * refSignal[t];
      }
      const signedWeight = dot >= 0 ? w : -w;

      for (let t = 0; t < numFrames; t++) {
        weightedAcc[t] += signedWeight * filteredSeries[t];
      }
      weightSum += w;
    }
  }

  const timeSignal = new Array<number>(numFrames);
  let sigSqSum = 0;
  for (let t = 0; t < numFrames; t++) {
    const val = weightSum > 0 ? weightedAcc[t] / weightSum : 0;
    timeSignal[t] = val;
    sigSqSum += val * val;
  }
  const signalRms = Math.sqrt(sigSqSum / numFrames);

  const fft = computeFftSpectrum(timeSignal, fps, {
    minFreqHz: bpFilter.lowHz,
    maxFreqHz: bpFilter.highHz,
  });

  const snrDb = fft.snrDb;

  const hasMeaningfulEnergy =
    maxEnergy > Math.max(0.5, medianEnergy + 5 * robustSigma) && signalRms > 0.1;
  const hasVibration = snrDb > 5.0 && hasMeaningfulEnergy;

  const dominantFreqHz = hasVibration ? fft.dominantFreqHz : 0;
  const rpm = dominantFreqHz * 60;

  return {
    hasVibration,
    dominantFreqHz,
    rpm,
    snrDb,
    fps,
    nyquistHz,
    autoBbox,
    energyMap,
    timeSignal,
    fftFreqs: fft.freqs,
    fftMagnitudes: fft.magnitudes,
    processingTimeMs: performance.now() - startTime,
  };
}
