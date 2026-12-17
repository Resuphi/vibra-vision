import { describe, expect, it } from 'vitest';
import { analyzeVibration } from '../detector';
import {
  generateSyntheticSequence,
  getSyntheticGroundTruthBbox,
} from '../synthetic';
import type { BoundingBox } from '../types';

function computeIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  const unionArea = a.w * a.h + b.w * b.h - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

describe('analyzeVibration DSP pipeline', () => {
  it('detects 7.0 Hz sub-pixel vibration within 2% error and localizes the vibrating region', () => {
    const targetFreqHz = 7.0;
    const sequence = generateSyntheticSequence({ freqHz: targetFreqHz });
    const groundTruth = getSyntheticGroundTruthBbox();

    const result = analyzeVibration(sequence);

    expect(result.hasVibration).toBe(true);
    expect(result.snrDb).toBeGreaterThan(5.0);

    const relativeError = Math.abs(result.dominantFreqHz - targetFreqHz) / targetFreqHz;
    expect(relativeError).toBeLessThan(0.02);
    expect(result.rpm).toBeCloseTo(result.dominantFreqHz * 60, 4);

    const iou = computeIoU(result.autoBbox, groundTruth);
    expect(iou).toBeGreaterThan(0.6);
  });

  it('detects 12.5 Hz sub-pixel vibration within 2% error and localizes the vibrating region', () => {
    const targetFreqHz = 12.5;
    const sequence = generateSyntheticSequence({ freqHz: targetFreqHz });
    const groundTruth = getSyntheticGroundTruthBbox();

    const result = analyzeVibration(sequence);

    expect(result.hasVibration).toBe(true);
    expect(result.snrDb).toBeGreaterThan(5.0);

    const relativeError = Math.abs(result.dominantFreqHz - targetFreqHz) / targetFreqHz;
    expect(relativeError).toBeLessThan(0.02);
    expect(result.rpm).toBeCloseTo(result.dominantFreqHz * 60, 4);

    const iou = computeIoU(result.autoBbox, groundTruth);
    expect(iou).toBeGreaterThan(0.6);
  });

  it('reports no vibration on a static scene with sensor noise only', () => {
    const sequence = generateSyntheticSequence({ freqHz: 7.0, amplitudePx: 0 });
    const result = analyzeVibration(sequence);

    expect(result.hasVibration).toBe(false);
  });

  it('preserves frequency accuracy when stabilization is enabled', () => {
    const targetFreqHz = 7.0;
    const sequence = generateSyntheticSequence({ freqHz: targetFreqHz });
    const result = analyzeVibration(sequence, { stabilize: true });

    expect(result.hasVibration).toBe(true);
    const relativeError = Math.abs(result.dominantFreqHz - targetFreqHz) / targetFreqHz;
    expect(relativeError).toBeLessThan(0.02);
  });
});
