import { describe, expect, it } from 'vitest';
import { magnifyMotion } from '../magnifier';
import {
  buildLaplacianPyramid,
  collapseLaplacianPyramid,
} from '../pyramid';
import {
  generateSyntheticSequence,
  getSyntheticGroundTruthBbox,
} from '../synthetic';
import type { BoundingBox, FrameSequence } from '../types';

/**
 * Compute mean frame luminance and verify every RGBA byte is finite in [0, 255].
 */
function inspectSequenceHealth(seq: FrameSequence): {
  allFinite: boolean;
  meanLuminance: number;
  maxFrameMeanDrift: number;
  saturatedRatio: number;
} {
  let allFinite = true;
  let totalLum = 0;
  let totalPixels = 0;
  let saturatedCount = 0;
  const frameMeans: number[] = [];

  for (const frame of seq.frames) {
    let frameSum = 0;
    const pixelCount = seq.width * seq.height;
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      const r = frame[p];
      const g = frame[p + 1];
      const b = frame[p + 2];
      const a = frame[p + 3];
      if (
        !Number.isFinite(r) ||
        !Number.isFinite(g) ||
        !Number.isFinite(b) ||
        !Number.isFinite(a)
      ) {
        allFinite = false;
      }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      frameSum += lum;
      if (lum <= 1 || lum >= 254) {
        saturatedCount++;
      }
    }
    const frameMean = frameSum / pixelCount;
    frameMeans.push(frameMean);
    totalLum += frameSum;
    totalPixels += pixelCount;
  }

  const meanLuminance = totalLum / totalPixels;
  let maxFrameMeanDrift = 0;
  for (const m of frameMeans) {
    const drift = Math.abs(m - meanLuminance);
    if (drift > maxFrameMeanDrift) maxFrameMeanDrift = drift;
  }

  return {
    allFinite,
    meanLuminance,
    maxFrameMeanDrift,
    saturatedRatio: saturatedCount / totalPixels,
  };
}

/**
 * Measure temporal RMS luminance modulation inside a normalized bounding box
 * (excluding boundary frames where bandpass edge taper occurs).
 */
function measureRegionMotionRms(
  seq: FrameSequence,
  bbox: BoundingBox
): number {
  const { width, height, frames } = seq;
  const numFrames = frames.length;
  const startT = Math.min(10, Math.floor(numFrames * 0.1));
  const endT = Math.max(startT + 1, numFrames - startT);
  const countT = endT - startT;

  const x0 = Math.floor(bbox.x * width);
  const y0 = Math.floor(bbox.y * height);
  const x1 = Math.min(width - 1, Math.ceil((bbox.x + bbox.w) * width) - 1);
  const y1 = Math.min(height - 1, Math.ceil((bbox.y + bbox.h) * height) - 1);

  let varSum = 0;
  let pixelCount = 0;

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const p = (row + x) * 4;
      let mean = 0;
      for (let t = startT; t < endT; t++) {
        const f = frames[t];
        mean += 0.299 * f[p] + 0.587 * f[p + 1] + 0.114 * f[p + 2];
      }
      mean /= countT;

      let sq = 0;
      for (let t = startT; t < endT; t++) {
        const f = frames[t];
        const lum = 0.299 * f[p] + 0.587 * f[p + 1] + 0.114 * f[p + 2];
        const d = lum - mean;
        sq += d * d;
      }
      varSum += sq / countT;
      pixelCount++;
    }
  }

  return pixelCount > 0 ? Math.sqrt(varSum / pixelCount) : 0;
}

describe('Laplacian pyramid module', () => {
  it('achieves near-exact reconstruction for 3 and 4 pyramid levels', () => {
    const w = 64;
    const h = 48;
    const plane = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        plane[y * w + x] =
          120 + 60 * Math.sin(x * 0.25) + 40 * Math.cos(y * 0.3);
      }
    }

    for (const levels of [3, 4] as const) {
      const pyr = buildLaplacianPyramid(plane, w, h, levels);
      const recon = collapseLaplacianPyramid(pyr);
      expect(recon.width).toBe(w);
      expect(recon.height).toBe(h);

      let maxErr = 0;
      for (let i = 0; i < plane.length; i++) {
        const err = Math.abs(recon.data[i] - plane[i]);
        if (err > maxErr) maxErr = err;
      }
      expect(maxErr).toBeLessThan(1e-3);
    }
  });

  it('safely aligns non-multiple-of-8 dimensions without NaN', () => {
    const w = 53;
    const h = 39;
    const plane = new Float32Array(w * h).fill(100);
    const pyr = buildLaplacianPyramid(plane, w, h, 4);

    expect(pyr.width).toBe(48);
    expect(pyr.height).toBe(32);

    const recon = collapseLaplacianPyramid(pyr);
    expect(recon.width).toBe(48);
    expect(recon.height).toBe(32);
    for (let i = 0; i < recon.data.length; i++) {
      expect(Number.isFinite(recon.data[i])).toBe(true);
      expect(recon.data[i]).toBeCloseTo(100, 3);
    }
  });
});

describe('magnifyMotion (euler and phase)', () => {
  const original = generateSyntheticSequence({
    freqHz: 7.0,
    amplitudePx: 0.5,
  });
  const bbox = getSyntheticGroundTruthBbox();
  const origHealth = inspectSequenceHealth(original);
  const origEdgeMotionRms = measureRegionMotionRms(original, bbox);

  it('amplifies 7.0 Hz edge motion cleanly with classical Eulerian method (alpha=20)', () => {
    const progressEvents: number[] = [];
    const result = magnifyMotion(original, {
      method: 'euler',
      alpha: 20,
      lowHz: 5.0,
      highHz: 9.0,
      onProgress: (_stage, pct) => progressEvents.push(pct),
    });

    expect(result.sequence.width).toBe(original.width);
    expect(result.sequence.height).toBe(original.height);
    expect(result.sequence.frames.length).toBe(original.frames.length);
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    const health = inspectSequenceHealth(result.sequence);
    expect(health.allFinite).toBe(true);
    // Brightness must not blow up or drift wildly
    expect(Math.abs(health.meanLuminance - origHealth.meanLuminance)).toBeLessThan(15);
    expect(health.maxFrameMeanDrift).toBeLessThan(15);
    expect(health.saturatedRatio).toBeLessThan(0.15);

    const magEdgeMotionRms = measureRegionMotionRms(result.sequence, bbox);
    expect(magEdgeMotionRms).toBeGreaterThan(origEdgeMotionRms * 1.8);
  });

  it('amplifies 7.0 Hz edge motion cleanly with Riesz phase-based method (alpha=20)', () => {
    const progressEvents: number[] = [];
    const result = magnifyMotion(original, {
      method: 'phase',
      alpha: 20,
      lowHz: 5.0,
      highHz: 9.0,
      onProgress: (_stage, pct) => progressEvents.push(pct),
    });

    expect(result.sequence.width).toBe(original.width);
    expect(result.sequence.height).toBe(original.height);
    expect(result.sequence.frames.length).toBe(original.frames.length);
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    const health = inspectSequenceHealth(result.sequence);
    expect(health.allFinite).toBe(true);
    // Brightness must remain tightly bounded (phase rotation preserves band energy)
    expect(Math.abs(health.meanLuminance - origHealth.meanLuminance)).toBeLessThan(15);
    expect(health.maxFrameMeanDrift).toBeLessThan(15);
    expect(health.saturatedRatio).toBeLessThan(0.15);

    const magEdgeMotionRms = measureRegionMotionRms(result.sequence, bbox);
    expect(magEdgeMotionRms).toBeGreaterThan(origEdgeMotionRms * 1.8);
  });
});
