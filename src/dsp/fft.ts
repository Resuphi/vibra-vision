export interface FftResult {
  dominantFreqHz: number;
  peakMagnitude: number;
  snrDb: number;
  fftSize: number;
  freqs: number[];
  magnitudes: number[];
}

export interface FftOptions {
  /** Minimum search frequency in Hz (exclusive of DC). */
  minFreqHz?: number;
  /** Maximum search frequency in Hz (up to Nyquist). */
  maxFreqHz?: number;
}

/**
 * Next power of two >= n.
 */
export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

/**
 * In-place iterative Radix-2 Cooley-Tukey 1D FFT.
 * re and im must have identical power-of-two lengths.
 */
export function radix2Fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a power of 2, got ${n}`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;

    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;

      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  // Cooley-Tukey butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;

      for (let j = 0; j < halfLen; j++) {
        const uIdx = i + j;
        const vIdx = uIdx + halfLen;

        const vRe = re[vIdx] * wRe - im[vIdx] * wIm;
        const vIm = re[vIdx] * wIm + im[vIdx] * wRe;

        re[vIdx] = re[uIdx] - vRe;
        im[vIdx] = im[uIdx] - vIm;
        re[uIdx] += vRe;
        im[uIdx] += vIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

/**
 * Compute zero-padded Hanning-windowed 1D FFT spectrum with parabolic peak
 * interpolation and SNR estimation in dB.
 */
export function computeFftSpectrum(
  signal: ArrayLike<number>,
  fps: number,
  options?: FftOptions
): FftResult {
  const n = signal.length;
  if (n < 4 || fps <= 0) {
    return {
      dominantFreqHz: 0,
      peakMagnitude: 0,
      snrDb: 0,
      fftSize: 0,
      freqs: [],
      magnitudes: [],
    };
  }

  // Minimum 8x zero-padding rounded up to next power of 2 (e.g. 180 -> 2048)
  const fftSize = nextPowerOfTwo(n * 8);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  // DC removal
  let mean = 0;
  for (let i = 0; i < n; i++) {
    mean += signal[i];
  }
  mean /= n;

  // Hanning windowing
  let windowSum = 0;
  const denom = n > 1 ? n - 1 : 1;
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    re[i] = (signal[i] - mean) * w;
    windowSum += w;
  }

  radix2Fft(re, im);

  const halfN = fftSize >> 1;
  const binResHz = fps / fftSize;
  const scale = windowSum > 0 ? 2 / windowSum : 1;

  const freqs = new Array<number>(halfN + 1);
  const magnitudes = new Array<number>(halfN + 1);

  for (let k = 0; k <= halfN; k++) {
    freqs[k] = k * binResHz;
    const mag = Math.hypot(re[k], im[k]) * scale;
    magnitudes[k] = k === 0 || k === halfN ? mag * 0.5 : mag;
  }

  const nyquist = fps / 2;
  const minFreqHz = Math.max(binResHz, options?.minFreqHz ?? binResHz);
  const maxFreqHz = Math.min(nyquist, options?.maxFreqHz ?? nyquist);

  const minBin = Math.max(1, Math.floor(minFreqHz / binResHz));
  const maxBin = Math.min(halfN - 1, Math.ceil(maxFreqHz / binResHz));

  let peakBin = minBin;
  let peakVal = -1;
  for (let k = minBin; k <= maxBin; k++) {
    if (magnitudes[k] > peakVal) {
      peakVal = magnitudes[k];
      peakBin = k;
    }
  }

  // Parabolic peak interpolation around peakBin
  let delta = 0;
  let peakMagnitude = Math.max(0, peakVal);
  if (peakBin > 0 && peakBin < halfN) {
    const alpha = magnitudes[peakBin - 1];
    const beta = magnitudes[peakBin];
    const gamma = magnitudes[peakBin + 1];
    const pDenom = alpha - 2 * beta + gamma;
    if (Math.abs(pDenom) > 1e-12) {
      delta = (0.5 * (alpha - gamma)) / pDenom;
      if (delta > 0.5) delta = 0.5;
      if (delta < -0.5) delta = -0.5;
      peakMagnitude = Math.max(beta, beta - 0.25 * (alpha - gamma) * delta);
    }
  }

  const dominantFreqHz = (peakBin + delta) * binResHz;

  // Estimate noise floor (RMS of in-band bins outside the Hanning main lobe)
  const lobeHalfWidth = Math.max(3, Math.ceil(2.5 * (fftSize / n)));
  let noiseSqSum = 0;
  let noiseCount = 0;
  for (let k = minBin; k <= maxBin; k++) {
    if (Math.abs(k - peakBin) > lobeHalfWidth) {
      const m = magnitudes[k];
      noiseSqSum += m * m;
      noiseCount++;
    }
  }

  let snrDb = 0;
  if (noiseCount > 0 && peakMagnitude > 0) {
    const noiseRms = Math.sqrt(noiseSqSum / noiseCount);
    snrDb = 20 * Math.log10(peakMagnitude / Math.max(noiseRms, 1e-12));
  }

  return {
    dominantFreqHz,
    peakMagnitude,
    snrDb,
    fftSize,
    freqs,
    magnitudes,
  };
}
