export interface FrameSequence {
  /** Frame width in pixels (must be a multiple of 8 for pyramid compatibility). */
  width: number;
  /** Frame height in pixels (must be a multiple of 8 for pyramid compatibility). */
  height: number;
  /** Frames per second. */
  fps: number;
  /** Sequence of RGBA frame buffers, each of length width * height * 4. */
  frames: Uint8ClampedArray[];
}

export interface BoundingBox {
  /** Normalized left coordinate [0, 1]. */
  x: number;
  /** Normalized top coordinate [0, 1]. */
  y: number;
  /** Normalized width [0, 1]. */
  w: number;
  /** Normalized height [0, 1]. */
  h: number;
}

export interface AnalysisResult {
  hasVibration: boolean;
  dominantFreqHz: number;
  rpm: number;
  snrDb: number;
  fps: number;
  nyquistHz: number;
  autoBbox: BoundingBox;
  energyMap: Float32Array;
  timeSignal: number[];
  fftFreqs: number[];
  fftMagnitudes: number[];
  processingTimeMs: number;
}

export interface BandpassOptions {
  /** Low cutoff frequency in Hz (default: 1.5). */
  lowHz?: number;
  /** High cutoff frequency in Hz (default: min(25, nyquist - 1)). */
  highHz?: number;
}

export interface AnalyzeOptions extends BandpassOptions {
  /** Enable sub-pixel global camera shake stabilization before analysis (default: false). */
  stabilize?: boolean;
}
