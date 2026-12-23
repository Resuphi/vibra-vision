import { analyzeVibration } from '../dsp/detector';
import {
  magnifyMotion,
  type MagnifyMethod,
} from '../dsp/magnifier';
import { generateSyntheticSequence } from '../dsp/synthetic';
import type {
  AnalysisResult,
  BandpassOptions,
  FrameSequence,
} from '../dsp/types';

export interface AnalyzeFramesOptions extends BandpassOptions {
  alpha?: number;
  method?: MagnifyMethod;
  stabilize?: boolean;
  pyramidLevels?: 3 | 4;
  /** When true, runs detection & FFT only without generating magnified frames (used by live radar loop). */
  detectOnly?: boolean;
}

export interface AnalyzeFramesRequest {
  id?: string;
  type: 'ANALYZE_FRAMES';
  sequence: FrameSequence;
  options?: AnalyzeFramesOptions;
}

export interface RunSyntheticRequest {
  id?: string;
  type: 'RUN_SYNTHETIC';
  targetFreq?: number;
  alpha?: number;
  method?: MagnifyMethod;
  amplitudePx?: number;
  stabilize?: boolean;
  pyramidLevels?: 3 | 4;
}

export interface CompareMethodsRequest {
  id?: string;
  type: 'COMPARE_METHODS';
  sequence: FrameSequence;
  options?: Omit<AnalyzeFramesOptions, 'method'>;
}

export type DspWorkerRequest =
  | AnalyzeFramesRequest
  | RunSyntheticRequest
  | CompareMethodsRequest;

export interface DspProgressMessage {
  id?: string;
  type: 'PROGRESS';
  stage: string;
  percent: number;
}

export interface AnalyzeFramesResponse {
  id?: string;
  type: 'ANALYZE_FRAMES_RESULT';
  analysis: AnalysisResult;
  magnifiedSequence: FrameSequence;
  method: MagnifyMethod;
  alpha: number;
  magnifyTimeMs: number;
  totalProcessingTimeMs: number;
}

export interface RunSyntheticResponse {
  id?: string;
  type: 'RUN_SYNTHETIC_RESULT';
  targetFreq: number;
  errorPercent: number;
  analysis: AnalysisResult;
  originalSequence: FrameSequence;
  magnifiedSequence: FrameSequence;
  method: MagnifyMethod;
  alpha: number;
  magnifyTimeMs: number;
  totalProcessingTimeMs: number;
}

export interface MethodComparisonEntry {
  method: MagnifyMethod;
  dominantFreqHz: number;
  rpm: number;
  snrDb: number;
  processingTimeMs: number;
  analysis: AnalysisResult;
  magnifiedSequence: FrameSequence;
}

export interface CompareMethodsResponse {
  id?: string;
  type: 'COMPARE_METHODS_RESULT';
  baseAnalysis: AnalysisResult;
  alpha: number;
  phase: MethodComparisonEntry;
  euler: MethodComparisonEntry;
  totalProcessingTimeMs: number;
}

export interface DspErrorResponse {
  id?: string;
  type: 'ERROR';
  error: string;
}

export type DspWorkerResponse =
  | DspProgressMessage
  | AnalyzeFramesResponse
  | RunSyntheticResponse
  | CompareMethodsResponse
  | DspErrorResponse;

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<DspWorkerRequest>) => void) | null;
  postMessage(message: DspWorkerResponse, transfer?: Transferable[]): void;
}

const workerSelf = self as unknown as WorkerScopeLike;

function postProgress(id: string | undefined, stage: string, percent: number): void {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  workerSelf.postMessage({
    id,
    type: 'PROGRESS',
    stage,
    percent: clamped,
  });
}

/**
 * Collect unique, standalone ArrayBuffer instances from typed array views
 * so they can be transferred back to the main thread without copying.
 */
function collectTransferables(views: ArrayBufferView[]): Transferable[] {
  const set = new Set<Transferable>();
  for (const view of views) {
    const buf = view.buffer;
    if (
      buf instanceof ArrayBuffer &&
      view.byteOffset === 0 &&
      view.byteLength === buf.byteLength
    ) {
      set.add(buf);
    }
  }
  return Array.from(set);
}

/**
 * Derive bandpass cutoff range for magnification: respects explicit cutoffs,
 * or narrows smoothly around the detected dominant frequency when vibration is present.
 */
function resolveMagnifyBand(
  analysis: AnalysisResult,
  options?: BandpassOptions
): BandpassOptions {
  if (options?.lowHz !== undefined || options?.highHz !== undefined) {
    return { lowHz: options.lowHz, highHz: options.highHz };
  }

  if (analysis.hasVibration && analysis.dominantFreqHz > 0) {
    const halfWidth = Math.max(1.2, analysis.dominantFreqHz * 0.2);
    const lowHz = Math.max(0.8, analysis.dominantFreqHz - halfWidth);
    const highHz = Math.min(
      Math.max(lowHz + 0.5, analysis.nyquistHz - 1),
      analysis.dominantFreqHz + halfWidth
    );
    return { lowHz, highHz };
  }

  return {};
}

function handleAnalyzeFrames(req: AnalyzeFramesRequest): void {
  const totalStart = performance.now();
  const { id, sequence, options } = req;
  const method: MagnifyMethod = options?.method ?? 'phase';
  const alpha = options?.alpha ?? 20;
  const stabilize = options?.stabilize ?? false;
  const pyramidLevels = options?.pyramidLevels ?? 4;

  postProgress(id, 'Hizalanıyor', 8);
  postProgress(id, 'Enerji Haritası & FFT', 20);

  const analysis = analyzeVibration(sequence, {
    lowHz: options?.lowHz,
    highHz: options?.highHz,
    stabilize,
  });

  if (options?.detectOnly) {
    postProgress(id, 'Enerji Haritası & FFT', 100);
    const emptyMagnified: FrameSequence = {
      width: sequence.width,
      height: sequence.height,
      fps: analysis.fps,
      frames: [],
    };
    const response: AnalyzeFramesResponse = {
      id,
      type: 'ANALYZE_FRAMES_RESULT',
      analysis,
      magnifiedSequence: emptyMagnified,
      method,
      alpha,
      magnifyTimeMs: 0,
      totalProcessingTimeMs: performance.now() - totalStart,
    };
    const transfer = collectTransferables([analysis.energyMap]);
    workerSelf.postMessage(response, transfer);
    return;
  }

  postProgress(id, 'Hareket Büyütülüyor', 45);

  const magnifyBand = resolveMagnifyBand(analysis, options);
  const magnified = magnifyMotion(sequence, {
    method,
    alpha,
    pyramidLevels,
    stabilize,
    lowHz: magnifyBand.lowHz,
    highHz: magnifyBand.highHz,
    onProgress: (stage, pct) => {
      postProgress(id, stage, 45 + pct * 0.55);
    },
  });

  const response: AnalyzeFramesResponse = {
    id,
    type: 'ANALYZE_FRAMES_RESULT',
    analysis,
    magnifiedSequence: magnified.sequence,
    method,
    alpha,
    magnifyTimeMs: magnified.processingTimeMs,
    totalProcessingTimeMs: performance.now() - totalStart,
  };

  const transfer = collectTransferables([
    analysis.energyMap,
    ...magnified.sequence.frames,
  ]);
  workerSelf.postMessage(response, transfer);
}

function handleRunSynthetic(req: RunSyntheticRequest): void {
  const totalStart = performance.now();
  const { id } = req;
  const targetFreq = Math.max(0, Math.min(30, req.targetFreq ?? 7.0));
  const alpha = req.alpha ?? 20;
  const method: MagnifyMethod = req.method ?? 'phase';
  const amplitudePx = targetFreq <= 0.05 ? 0 : (req.amplitudePx ?? 0.5);
  const stabilize = req.stabilize ?? false;
  const pyramidLevels = req.pyramidLevels ?? 4;

  postProgress(id, 'Hizalanıyor', 5);

  const originalSequence = generateSyntheticSequence({
    freqHz: targetFreq,
    amplitudePx,
  });

  postProgress(id, 'Enerji Haritası & FFT', 20);

  // Use the full honest blind measurement band (0.7 Hz – 28.5 Hz for 60 FPS)
  // without leaking targetFreq into the detector.
  const analysis = analyzeVibration(originalSequence, {
    stabilize,
    lowHz: 0.7,
    highHz: 28.5,
  });
  const errorPercent =
    targetFreq > 0.05
      ? (Math.abs(analysis.dominantFreqHz - targetFreq) / targetFreq) * 100
      : 0;

  postProgress(id, 'Hareket Büyütülüyor', 45);

  const magnifyBand = resolveMagnifyBand(analysis);
  const magnified = magnifyMotion(originalSequence, {
    method,
    alpha,
    pyramidLevels,
    stabilize,
    lowHz: magnifyBand.lowHz,
    highHz: magnifyBand.highHz,
    onProgress: (stage, pct) => {
      postProgress(id, stage, 45 + pct * 0.55);
    },
  });

  const response: RunSyntheticResponse = {
    id,
    type: 'RUN_SYNTHETIC_RESULT',
    targetFreq,
    errorPercent,
    analysis,
    originalSequence,
    magnifiedSequence: magnified.sequence,
    method,
    alpha,
    magnifyTimeMs: magnified.processingTimeMs,
    totalProcessingTimeMs: performance.now() - totalStart,
  };

  const transfer = collectTransferables([
    analysis.energyMap,
    ...originalSequence.frames,
    ...magnified.sequence.frames,
  ]);
  workerSelf.postMessage(response, transfer);
}

function handleCompareMethods(req: CompareMethodsRequest): void {
  const totalStart = performance.now();
  const { id, sequence, options } = req;
  const alpha = options?.alpha ?? 20;
  const stabilize = options?.stabilize ?? false;
  const pyramidLevels = options?.pyramidLevels ?? 4;

  postProgress(id, 'Hizalanıyor', 5);
  postProgress(id, 'Enerji Haritası & FFT', 15);

  const baseAnalysis = analyzeVibration(sequence, {
    lowHz: options?.lowHz,
    highHz: options?.highHz,
    stabilize,
  });

  const magnifyBand = resolveMagnifyBand(baseAnalysis, options);

  // 1. Run Riesz Phase-Based magnification
  postProgress(id, 'Hareket Büyütülüyor (Faz / Riesz)', 25);
  const phaseMag = magnifyMotion(sequence, {
    method: 'phase',
    alpha,
    pyramidLevels,
    stabilize,
    lowHz: magnifyBand.lowHz,
    highHz: magnifyBand.highHz,
    onProgress: (_stage, pct) => {
      postProgress(id, 'Hareket Büyütülüyor (Faz / Riesz)', 25 + pct * 0.3);
    },
  });
  const phaseAnalysis = analyzeVibration(phaseMag.sequence, {
    lowHz: options?.lowHz,
    highHz: options?.highHz,
    stabilize: false,
  });

  // 2. Run Classical Eulerian magnification
  postProgress(id, 'Hareket Büyütülüyor (Euler)', 60);
  const eulerMag = magnifyMotion(sequence, {
    method: 'euler',
    alpha,
    pyramidLevels,
    stabilize,
    lowHz: magnifyBand.lowHz,
    highHz: magnifyBand.highHz,
    onProgress: (_stage, pct) => {
      postProgress(id, 'Hareket Büyütülüyor (Euler)', 60 + pct * 0.32);
    },
  });
  const eulerAnalysis = analyzeVibration(eulerMag.sequence, {
    lowHz: options?.lowHz,
    highHz: options?.highHz,
    stabilize: false,
  });

  postProgress(id, 'Karşılaştırma Tamamlandı', 100);

  const response: CompareMethodsResponse = {
    id,
    type: 'COMPARE_METHODS_RESULT',
    baseAnalysis,
    alpha,
    phase: {
      method: 'phase',
      dominantFreqHz: phaseAnalysis.dominantFreqHz,
      rpm: phaseAnalysis.rpm,
      snrDb: phaseAnalysis.snrDb,
      processingTimeMs: phaseMag.processingTimeMs,
      analysis: phaseAnalysis,
      magnifiedSequence: phaseMag.sequence,
    },
    euler: {
      method: 'euler',
      dominantFreqHz: eulerAnalysis.dominantFreqHz,
      rpm: eulerAnalysis.rpm,
      snrDb: eulerAnalysis.snrDb,
      processingTimeMs: eulerMag.processingTimeMs,
      analysis: eulerAnalysis,
      magnifiedSequence: eulerMag.sequence,
    },
    totalProcessingTimeMs: performance.now() - totalStart,
  };

  const transfer = collectTransferables([
    baseAnalysis.energyMap,
    phaseAnalysis.energyMap,
    eulerAnalysis.energyMap,
    ...phaseMag.sequence.frames,
    ...eulerMag.sequence.frames,
  ]);
  workerSelf.postMessage(response, transfer);
}

workerSelf.onmessage = (event: MessageEvent<DspWorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'ANALYZE_FRAMES':
        handleAnalyzeFrames(req);
        break;
      case 'RUN_SYNTHETIC':
        handleRunSynthetic(req);
        break;
      case 'COMPARE_METHODS':
        handleCompareMethods(req);
        break;
      default: {
        const exhaustive: never = req;
        throw new Error(`Bilinmeyen worker komutu: ${String(exhaustive)}`);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerSelf.postMessage({
      id: req?.id,
      type: 'ERROR',
      error: message,
    });
  }
};
