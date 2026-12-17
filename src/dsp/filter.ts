import type { BandpassOptions } from './types';

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface BandpassFilter {
  lowHz: number;
  highHz: number;
  fps: number;
  sections: [BiquadCoefficients, BiquadCoefficients];
}

export interface FilterWorkspace {
  padded: Float32Array;
  temp: Float32Array;
}

/**
 * Clamp bandpass cutoffs safely below the Nyquist frequency (fps / 2).
 */
export function resolveBandpassRange(
  fps: number,
  options?: BandpassOptions
): { lowHz: number; highHz: number } {
  const nyquist = fps / 2;
  const maxSafeHigh = Math.max(0.5, Math.min(nyquist - 1, nyquist * 0.95));
  const defaultHigh = Math.min(25, maxSafeHigh);
  const requestedHigh = options?.highHz ?? defaultHigh;
  const highHz = Math.max(0.5, Math.min(requestedHigh, maxSafeHigh));

  const requestedLow = options?.lowHz ?? 1.5;
  const lowHz = Math.max(0.1, Math.min(requestedLow, highHz * 0.8));

  return { lowHz, highHz };
}

/**
 * 2nd-order Butterworth lowpass biquad via bilinear transform.
 */
function designButterworthLowpass(fc: number, fs: number): BiquadCoefficients {
  const k = Math.tan((Math.PI * fc) / fs);
  const k2 = k * k;
  const norm = 1 / (1 + Math.SQRT2 * k + k2);
  const b0 = k2 * norm;
  return {
    b0,
    b1: 2 * b0,
    b2: b0,
    a1: 2 * (k2 - 1) * norm,
    a2: (1 - Math.SQRT2 * k + k2) * norm,
  };
}

/**
 * 2nd-order Butterworth highpass biquad via bilinear transform.
 */
function designButterworthHighpass(fc: number, fs: number): BiquadCoefficients {
  const k = Math.tan((Math.PI * fc) / fs);
  const k2 = k * k;
  const norm = 1 / (1 + Math.SQRT2 * k + k2);
  const b0 = norm;
  return {
    b0,
    b1: -2 * b0,
    b2: b0,
    a1: 2 * (k2 - 1) * norm,
    a2: (1 - Math.SQRT2 * k + k2) * norm,
  };
}

/**
 * Create a 2nd-order Butterworth bandpass filter implemented as a
 * highpass + lowpass biquad cascade using the bilinear transform.
 */
export function createBandpassFilter(
  fps: number,
  options?: BandpassOptions
): BandpassFilter {
  const { lowHz, highHz } = resolveBandpassRange(fps, options);
  const hp = designButterworthHighpass(lowHz, fps);
  const lp = designButterworthLowpass(highHz, fps);
  return {
    lowHz,
    highHz,
    fps,
    sections: [hp, lp],
  };
}

/**
 * Allocate reusable scratch buffers for zero-allocation batch filtfilt calls.
 */
export function createFilterWorkspace(signalLength: number): FilterWorkspace {
  const padLen = Math.min(18, Math.max(0, signalLength - 1));
  const totalLen = signalLength + 2 * padLen;
  return {
    padded: new Float32Array(totalLen),
    temp: new Float32Array(totalLen),
  };
}

function applyBiquadForward(
  input: Float32Array,
  output: Float32Array,
  length: number,
  c: BiquadCoefficients
): void {
  const { b0, b1, b2, a1, a2 } = c;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < length; i++) {
    const x = input[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    output[i] = y;
  }
}

function reverseInPlace(buf: Float32Array, length: number): void {
  let left = 0;
  let right = length - 1;
  while (left < right) {
    const tmp = buf[left];
    buf[left] = buf[right];
    buf[right] = tmp;
    left++;
    right--;
  }
}

/**
 * Zero-phase forward-backward bandpass filtering (filtfilt equivalent)
 * with odd-reflected edge padding.
 */
export function filtfiltBandpass(
  signal: Float32Array,
  filter: BandpassFilter,
  out?: Float32Array,
  workspace?: FilterWorkspace
): Float32Array {
  const n = signal.length;
  const result = out ?? new Float32Array(n);
  if (n < 4) {
    result.fill(0);
    return result;
  }

  // Remove DC mean first to eliminate edge step transients in bandpass filtering.
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += signal[i];
  }
  const mean = sum / n;

  const padLen = Math.min(18, n - 1);
  const totalLen = n + 2 * padLen;

  const padded =
    workspace && workspace.padded.length >= totalLen
      ? workspace.padded
      : new Float32Array(totalLen);
  const temp =
    workspace && workspace.temp.length >= totalLen
      ? workspace.temp
      : new Float32Array(totalLen);

  // Copy centered signal into middle
  for (let i = 0; i < n; i++) {
    padded[padLen + i] = signal[i] - mean;
  }

  // Odd-reflected left padding: 2*x[0] - x[padLen - i]
  const first = padded[padLen];
  for (let i = 0; i < padLen; i++) {
    padded[i] = 2 * first - padded[padLen + (padLen - i)];
  }

  // Odd-reflected right padding: 2*x[n-1] - x[n-2-i]
  const last = padded[padLen + n - 1];
  for (let i = 0; i < padLen; i++) {
    padded[padLen + n + i] = 2 * last - padded[padLen + n - 2 - i];
  }

  const [hp, lp] = filter.sections;

  // Forward pass through biquad cascade
  applyBiquadForward(padded, temp, totalLen, hp);
  applyBiquadForward(temp, padded, totalLen, lp);

  // Reverse for zero-phase backward pass
  reverseInPlace(padded, totalLen);

  // Backward pass through biquad cascade
  applyBiquadForward(padded, temp, totalLen, hp);
  applyBiquadForward(temp, padded, totalLen, lp);

  // Reverse back to original time orientation and extract unpadded region
  reverseInPlace(padded, totalLen);

  for (let i = 0; i < n; i++) {
    result[i] = padded[padLen + i];
  }

  return result;
}
