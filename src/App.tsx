import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LiveScannerView,
  type ScanSettings,
  type WorkerProgressState,
} from './components/LiveScannerView';
import {
  ResultView,
  type ScanResultPayload,
} from './components/ResultView';
import type { AnalysisResult, FrameSequence } from './dsp/types';
import { hapticSuccess, hapticWarning } from './utils/haptics';
import {
  initNativeChrome,
  registerHardwareBackHandler,
} from './utils/native';
import type {
  DspWorkerRequest,
  DspWorkerResponse,
} from './workers/dsp.worker';

interface PendingForegroundJob {
  id: string;
  kind: 'analyze' | 'synthetic' | 'compare';
  sourceLabel: string;
  originalSequence?: FrameSequence;
}

interface PendingRadarJob {
  id: string;
  resolve: (result: AnalysisResult | null) => void;
}

function cloneSequenceForTransfer(sequence: FrameSequence): {
  cloned: FrameSequence;
  transfer: Transferable[];
} {
  const frames = sequence.frames.map((frame) => new Uint8ClampedArray(frame));
  const transfer: Transferable[] = frames.map((frame) => frame.buffer);
  return {
    cloned: {
      width: sequence.width,
      height: sequence.height,
      fps: sequence.fps,
      frames,
    },
    transfer,
  };
}

export function App() {
  const [settings, setSettings] = useState<ScanSettings>({
    method: 'phase',
    alpha: 20,
    stabilize: false,
  });

  const [view, setView] = useState<'scanner' | 'result'>('scanner');
  const [resultData, setResultData] = useState<ScanResultPayload | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [isComparing, setIsComparing] = useState(false);
  const [workerProgress, setWorkerProgress] =
    useState<WorkerProgressState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqSeqRef = useRef(0);
  const foregroundJobRef = useRef<PendingForegroundJob | null>(null);
  const radarJobRef = useRef<PendingRadarJob | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const nextRequestId = useCallback((prefix: string) => {
    reqSeqRef.current += 1;
    return `${prefix}-${reqSeqRef.current}`;
  }, []);

  // Configure native Android/iOS status bar and hardware back button
  useEffect(() => {
    void initNativeChrome();
    return registerHardwareBackHandler(() => {
      if (viewRef.current === 'result') {
        setView('scanner');
        setIsComparing(false);
        setWorkerProgress(null);
        return true;
      }
      return false;
    });
  }, []);

  // Initialize and cleanly manage the Web Worker lifecycle via useRef
  useEffect(() => {
    const worker = new Worker(
      new URL('./workers/dsp.worker.ts', import.meta.url),
      { type: 'module' }
    );
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<DspWorkerResponse>) => {
      const msg = event.data;

      if (radarJobRef.current && msg.id === radarJobRef.current.id) {
        if (msg.type === 'PROGRESS') return;
        const pendingRadar = radarJobRef.current;
        radarJobRef.current = null;
        if (msg.type === 'ANALYZE_FRAMES_RESULT') {
          pendingRadar.resolve(msg.analysis);
        } else {
          pendingRadar.resolve(null);
        }
        return;
      }

      const activeJob = foregroundJobRef.current;
      if (!activeJob || msg.id !== activeJob.id) {
        return;
      }

      if (msg.type === 'PROGRESS') {
        setWorkerProgress({ stage: msg.stage, percent: msg.percent });
        return;
      }

      if (msg.type === 'ERROR') {
        foregroundJobRef.current = null;
        setIsProcessing(false);
        setIsComparing(false);
        setWorkerProgress(null);
        hapticWarning();
        setErrorMessage(
          msg.error || 'DSP işleme sırasında beklenmeyen bir hata oluştu.'
        );
        return;
      }

      if (msg.type === 'ANALYZE_FRAMES_RESULT') {
        foregroundJobRef.current = null;
        setIsProcessing(false);
        setWorkerProgress(null);
        hapticSuccess();

        const originalSequence =
          activeJob.originalSequence ?? msg.magnifiedSequence;

        setResultData({
          sourceLabel: activeJob.sourceLabel,
          analysis: msg.analysis,
          originalSequence,
          magnifiedSequence: msg.magnifiedSequence,
          method: msg.method,
          alpha: msg.alpha,
          magnifyTimeMs: msg.magnifyTimeMs,
          totalProcessingTimeMs: msg.totalProcessingTimeMs,
        });
        setView('result');
        window.scrollTo({ top: 0 });
        return;
      }

      if (msg.type === 'RUN_SYNTHETIC_RESULT') {
        foregroundJobRef.current = null;
        setIsProcessing(false);
        setWorkerProgress(null);
        hapticSuccess();

        setResultData({
          sourceLabel: `Sentetik ${msg.targetFreq.toFixed(1)} Hz`,
          analysis: msg.analysis,
          originalSequence: msg.originalSequence,
          magnifiedSequence: msg.magnifiedSequence,
          method: msg.method,
          alpha: msg.alpha,
          magnifyTimeMs: msg.magnifyTimeMs,
          totalProcessingTimeMs: msg.totalProcessingTimeMs,
          syntheticMeta: {
            targetFreqHz: msg.targetFreq,
            errorPercent: msg.errorPercent,
          },
        });
        setView('result');
        window.scrollTo({ top: 0 });
        return;
      }

      if (msg.type === 'COMPARE_METHODS_RESULT') {
        foregroundJobRef.current = null;
        setIsComparing(false);
        setWorkerProgress(null);
        hapticSuccess();
        setResultData((prev) =>
          prev
            ? {
                ...prev,
                comparison: msg,
              }
            : prev
        );
      }
    };

    worker.onerror = (err) => {
      if (radarJobRef.current) {
        radarJobRef.current.resolve(null);
        radarJobRef.current = null;
      }
      foregroundJobRef.current = null;
      setIsProcessing(false);
      setIsComparing(false);
      setWorkerProgress(null);
      hapticWarning();
      setErrorMessage(err.message || 'DSP Worker beklenmedik şekilde sonlandı.');
    };

    return () => {
      if (radarJobRef.current) {
        radarJobRef.current.resolve(null);
        radarJobRef.current = null;
      }
      foregroundJobRef.current = null;
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const handleScanCaptured = useCallback(
    (sequence: FrameSequence, sourceLabel: string) => {
      const worker = workerRef.current;
      if (!worker) {
        setErrorMessage('DSP motoru başlatılamadı.');
        return;
      }

      if (radarJobRef.current) {
        radarJobRef.current.resolve(null);
        radarJobRef.current = null;
      }

      const id = nextRequestId('analyze');
      foregroundJobRef.current = {
        id,
        kind: 'analyze',
        sourceLabel,
        originalSequence: sequence,
      };

      setErrorMessage(null);
      setIsProcessing(true);
      setWorkerProgress({ stage: 'Hizalanıyor', percent: 4 });

      const { cloned, transfer } = cloneSequenceForTransfer(sequence);
      const req: DspWorkerRequest = {
        id,
        type: 'ANALYZE_FRAMES',
        sequence: cloned,
        options: {
          method: settings.method,
          alpha: settings.alpha,
          stabilize: settings.stabilize,
        },
      };
      worker.postMessage(req, transfer);
    },
    [nextRequestId, settings]
  );

  const handleRadarAnalyze = useCallback(
    (sequence: FrameSequence): Promise<AnalysisResult | null> => {
      const worker = workerRef.current;
      if (!worker || foregroundJobRef.current) {
        return Promise.resolve(null);
      }

      if (radarJobRef.current) {
        radarJobRef.current.resolve(null);
        radarJobRef.current = null;
      }

      const id = nextRequestId('radar');
      return new Promise<AnalysisResult | null>((resolve) => {
        radarJobRef.current = { id, resolve };
        const transfer: Transferable[] = sequence.frames.map((f) => f.buffer);
        const req: DspWorkerRequest = {
          id,
          type: 'ANALYZE_FRAMES',
          sequence,
          options: {
            method: settings.method,
            alpha: settings.alpha,
            stabilize: settings.stabilize,
            detectOnly: true,
          },
        };
        worker.postMessage(req, transfer);
      });
    },
    [nextRequestId, settings]
  );

  const handleRunSynthetic = useCallback(
    (targetFreqHz: number) => {
      const worker = workerRef.current;
      if (!worker) {
        setErrorMessage('DSP motoru başlatılamadı.');
        return;
      }

      if (radarJobRef.current) {
        radarJobRef.current.resolve(null);
        radarJobRef.current = null;
      }

      const id = nextRequestId('synth');
      foregroundJobRef.current = {
        id,
        kind: 'synthetic',
        sourceLabel: `Sentetik ${targetFreqHz.toFixed(1)} Hz`,
      };

      setErrorMessage(null);
      setIsProcessing(true);
      setWorkerProgress({ stage: 'Hizalanıyor', percent: 5 });

      const req: DspWorkerRequest = {
        id,
        type: 'RUN_SYNTHETIC',
        targetFreq: targetFreqHz,
        alpha: settings.alpha,
        method: settings.method,
        stabilize: settings.stabilize,
      };
      worker.postMessage(req);
    },
    [nextRequestId, settings]
  );

  const handleCompareMethods = useCallback(() => {
    const worker = workerRef.current;
    if (!worker || !resultData) return;

    const id = nextRequestId('compare');
    foregroundJobRef.current = {
      id,
      kind: 'compare',
      sourceLabel: resultData.sourceLabel,
      originalSequence: resultData.originalSequence,
    };

    setIsComparing(true);
    setWorkerProgress({ stage: 'Karşılaştırılıyor', percent: 5 });

    const { cloned, transfer } = cloneSequenceForTransfer(
      resultData.originalSequence
    );
    const req: DspWorkerRequest = {
      id,
      type: 'COMPARE_METHODS',
      sequence: cloned,
      options: {
        alpha: resultData.alpha,
        stabilize: settings.stabilize,
      },
    };
    worker.postMessage(req, transfer);
  }, [nextRequestId, resultData, settings.stabilize]);

  const handleBackToScanner = useCallback(() => {
    setView('scanner');
    setIsComparing(false);
    setWorkerProgress(null);
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <div className="min-h-dvh w-full bg-canvas sm:flex sm:items-center sm:justify-center sm:bg-chassis sm:px-4 sm:py-6">
      <main className="flex min-h-dvh w-full flex-col bg-canvas sm:min-h-[760px] sm:max-w-[430px] sm:border sm:border-hairline-strong">
        {view === 'result' && resultData ? (
          <ResultView
            data={resultData}
            isComparing={isComparing}
            workerProgress={workerProgress}
            onBack={handleBackToScanner}
            onCompareMethods={handleCompareMethods}
          />
        ) : (
          <LiveScannerView
            settings={settings}
            onSettingsChange={setSettings}
            isProcessing={isProcessing}
            workerProgress={workerProgress}
            errorMessage={errorMessage}
            onClearError={() => setErrorMessage(null)}
            onScanCaptured={handleScanCaptured}
            onRadarAnalyze={handleRadarAnalyze}
            onRunSynthetic={handleRunSynthetic}
          />
        )}
      </main>
    </div>
  );
}

export default App;
