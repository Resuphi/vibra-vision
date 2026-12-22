import {
  Activity,
  Camera,
  CameraOff,
  Film,
  Gauge,
  RefreshCw,
  Repeat,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import type { MagnifyMethod } from '../dsp/magnifier';
import type { AnalysisResult, FrameSequence } from '../dsp/types';
import {
  captureLiveFrames,
  extractVideoFileFrames,
} from '../utils/capture';
import { hapticShutter, hapticTick, hapticWarning } from '../utils/haptics';

export interface ScanSettings {
  method: MagnifyMethod;
  alpha: 10 | 20 | 30;
  stabilize: boolean;
}

export interface WorkerProgressState {
  stage: string;
  percent: number;
}

interface LiveScannerViewProps {
  settings: ScanSettings;
  onSettingsChange: (next: ScanSettings) => void;
  isProcessing: boolean;
  workerProgress: WorkerProgressState | null;
  errorMessage: string | null;
  onClearError: () => void;
  onScanCaptured: (sequence: FrameSequence, sourceLabel: string) => void;
  onRadarAnalyze: (sequence: FrameSequence) => Promise<AnalysisResult | null>;
  onRunSynthetic: (targetFreqHz: number) => void;
}

type ActiveTab = 'camera' | 'gallery';
type CameraStatus = 'initializing' | 'ready' | 'denied' | 'unavailable';

const SYNTHETIC_PRESETS = [5.0, 7.0, 12.5, 18.0] as const;
const ALPHA_OPTIONS: readonly (10 | 20 | 30)[] = [10, 20, 30];

const REFERENCE_BANDS = [
  { label: 'Çamaşır / Kurutma', range: '8 – 18 Hz' },
  { label: 'Motor / Pompa', range: '12 – 25 Hz' },
  { label: 'Fan / Klima', range: '15 – 28 Hz' },
] as const;

function resolvePipelineStep(stage: string): number {
  const s = stage.toLowerCase();
  if (s.includes('büyüt')) return 3;
  if (s.includes('enerji') || s.includes('fft')) return 2;
  return 1;
}

export function LiveScannerView({
  settings,
  onSettingsChange,
  isProcessing,
  workerProgress,
  errorMessage,
  onClearError,
  onScanCaptured,
  onRadarAnalyze,
  onRunSynthetic,
}: LiveScannerViewProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('camera');
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('initializing');
  const [cameraErrorDetail, setCameraErrorDetail] = useState<string>('');
  const [cameraRetryKey, setCameraRetryKey] = useState(0);

  const [liveFps, setLiveFps] = useState<number>(30);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({
    w: 4,
    h: 3,
  });

  // Single 3-second scan state
  const [isRecording, setIsRecording] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(0);

  // Continuous loop radar state
  const [continuousLoop, setContinuousLoop] = useState(false);
  const [radarResult, setRadarResult] = useState<AnalysisResult | null>(null);
  const [radarAnalyzing, setRadarAnalyzing] = useState(false);
  const [radarCycleCount, setRadarCycleCount] = useState(0);

  // Gallery video extraction state
  const [extractingVideo, setExtractingVideo] = useState(false);
  const [extractProgress, setExtractProgress] = useState(0);
  const [extractFrameCount, setExtractFrameCount] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureAbortRef = useRef<AbortController | null>(null);
  const loopActiveRef = useRef(false);
  const radarAnalyzeRef = useRef(onRadarAnalyze);

  useEffect(() => {
    radarAnalyzeRef.current = onRadarAnalyze;
  }, [onRadarAnalyze]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const abortActiveCapture = useCallback(() => {
    if (captureAbortRef.current) {
      captureAbortRef.current.abort();
      captureAbortRef.current = null;
    }
  }, []);

  // Camera initialization & cleanup when on 'camera' tab
  useEffect(() => {
    if (activeTab !== 'camera') {
      loopActiveRef.current = false;
      setContinuousLoop(false);
      abortActiveCapture();
      stopCameraStream();
      return;
    }

    let cancelled = false;
    setCameraStatus('initializing');
    setCameraErrorDetail('');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraStatus('unavailable');
      setCameraErrorDetail(
        'Tarayıcıda kamera API desteği bulunamadı veya güvenli (HTTPS) bağlantı gerekiyor.'
      );
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          frameRate: { ideal: 60 },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        const trackFps = track?.getSettings().frameRate;
        if (trackFps && Number.isFinite(trackFps) && trackFps >= 10) {
          setLiveFps(trackFps);
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl
            .play()
            .then(() => {
              if (!cancelled) setCameraStatus('ready');
            })
            .catch(() => {
              if (!cancelled) setCameraStatus('ready');
            });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraStatus('denied');
          setCameraErrorDetail(
            'Kamera erişim izni reddedildi. İzin vererek tekrar deneyebilir veya Galeri & Demo sekmesini kullanabilirsiniz.'
          );
        } else {
          setCameraStatus('unavailable');
          setCameraErrorDetail(
            'Uygun bir kamera cihazı bulunamadı veya kamera başka bir uygulama tarafından kullanılıyor.'
          );
        }
      });

    return () => {
      cancelled = true;
      loopActiveRef.current = false;
      abortActiveCapture();
      stopCameraStream();
    };
  }, [activeTab, cameraRetryKey, abortActiveCapture, stopCameraStream]);

  // Real-time FPS telemetry meter while camera preview is active
  useEffect(() => {
    if (activeTab !== 'camera' || cameraStatus !== 'ready') return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;
    let handle: number | null = null;
    const timestamps: number[] = [];
    let lastUpdateMs = 0;
    const useRVFC = typeof videoEl.requestVideoFrameCallback === 'function';

    const recordTick = (now: number) => {
      if (cancelled) return;
      timestamps.push(now);
      while (timestamps.length > 1 && now - timestamps[0] > 1000) {
        timestamps.shift();
      }
      if (timestamps.length >= 6 && now - lastUpdateMs >= 400) {
        const span = timestamps[timestamps.length - 1] - timestamps[0];
        if (span > 50) {
          const measured = ((timestamps.length - 1) * 1000) / span;
          if (measured >= 5 && measured <= 240) {
            setLiveFps(measured);
          }
        }
        lastUpdateMs = now;
      }

      if (useRVFC) {
        handle = videoEl.requestVideoFrameCallback((t) => recordTick(t));
      } else {
        handle = requestAnimationFrame(recordTick);
      }
    };

    if (useRVFC) {
      handle = videoEl.requestVideoFrameCallback((t) => recordTick(t));
    } else {
      handle = requestAnimationFrame(recordTick);
    }

    return () => {
      cancelled = true;
      if (handle !== null) {
        if (useRVFC && typeof videoEl.cancelVideoFrameCallback === 'function') {
          videoEl.cancelVideoFrameCallback(handle);
        } else {
          cancelAnimationFrame(handle);
        }
      }
    };
  }, [activeTab, cameraStatus]);

  // Continuous Loop ("Sürekli Döngü") radar runner
  useEffect(() => {
    if (!continuousLoop || activeTab !== 'camera' || cameraStatus !== 'ready') {
      loopActiveRef.current = false;
      setRadarAnalyzing(false);
      return;
    }

    loopActiveRef.current = true;
    setLocalError(null);

    const runLoop = async () => {
      while (loopActiveRef.current) {
        const videoEl = videoRef.current;
        if (!videoEl || videoEl.readyState < 2) {
          await new Promise((r) => setTimeout(r, 150));
          continue;
        }

        const controller = new AbortController();
        captureAbortRef.current = controller;
        setIsRecording(true);
        setCaptureProgress(0);

        try {
          const seq = await captureLiveFrames(videoEl, {
            durationSec: 3.0,
            maxWidth: 240,
            signal: controller.signal,
            onProgress: (p, _count, fps) => {
              setCaptureProgress(p);
              if (fps >= 5) setLiveFps(fps);
            },
          });

          if (!loopActiveRef.current) break;

          setIsRecording(false);
          setRadarAnalyzing(true);
          const analysis = await radarAnalyzeRef.current(seq);
          if (!loopActiveRef.current) break;

          if (analysis) {
            setRadarResult(analysis);
            setRadarCycleCount((c) => c + 1);
            if (analysis.hasVibration) {
              hapticTick();
            }
          }
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') {
            break;
          }
          if (loopActiveRef.current) {
            hapticWarning();
            setLocalError(
              err instanceof Error
                ? err.message
                : 'Sürekli tarama sırasında hata oluştu.'
            );
            setContinuousLoop(false);
            break;
          }
        } finally {
          if (captureAbortRef.current === controller) {
            captureAbortRef.current = null;
          }
          setIsRecording(false);
          setRadarAnalyzing(false);
          setCaptureProgress(0);
        }
      }
    };

    void runLoop();

    return () => {
      loopActiveRef.current = false;
      abortActiveCapture();
    };
  }, [continuousLoop, activeTab, cameraStatus, abortActiveCapture]);

  const handleSingleScan = async () => {
    setLocalError(null);
    onClearError();
    hapticShutter();

    // If currently recording a single scan, allow tapping to cancel
    if (isRecording && !continuousLoop) {
      abortActiveCapture();
      setIsRecording(false);
      setCaptureProgress(0);
      return;
    }

    // Stop continuous loop if active before doing a full single scan
    if (continuousLoop) {
      loopActiveRef.current = false;
      setContinuousLoop(false);
      abortActiveCapture();
    }

    const videoEl = videoRef.current;
    if (!videoEl || cameraStatus !== 'ready') {
      hapticWarning();
      setLocalError('Kamera henüz hazır değil.');
      return;
    }

    const controller = new AbortController();
    captureAbortRef.current = controller;
    setIsRecording(true);
    setCaptureProgress(0);

    try {
      const sequence = await captureLiveFrames(videoEl, {
        durationSec: 3.0,
        maxWidth: 240,
        signal: controller.signal,
        onProgress: (p, _count, fps) => {
          setCaptureProgress(p);
          if (fps >= 5) setLiveFps(fps);
        },
      });
      setIsRecording(false);
      setCaptureProgress(0);
      onScanCaptured(sequence, 'Canlı Kamera');
    } catch (err: unknown) {
      setIsRecording(false);
      setCaptureProgress(0);
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      hapticWarning();
      setLocalError(
        err instanceof Error ? err.message : 'Kare yakalama başarısız oldu.'
      );
    } finally {
      if (captureAbortRef.current === controller) {
        captureAbortRef.current = null;
      }
    }
  };

  const handleToggleContinuous = () => {
    setLocalError(null);
    onClearError();
    if (isProcessing || (isRecording && !continuousLoop)) return;
    hapticTick();
    if (continuousLoop) {
      loopActiveRef.current = false;
      abortActiveCapture();
      setContinuousLoop(false);
    } else {
      setRadarResult(null);
      setRadarCycleCount(0);
      setContinuousLoop(true);
    }
  };

  const handleVideoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    hapticTick();
    setLocalError(null);
    onClearError();
    setExtractingVideo(true);
    setExtractProgress(0);
    setExtractFrameCount(0);

    const controller = new AbortController();
    captureAbortRef.current = controller;

    try {
      const sequence = await extractVideoFileFrames(file, {
        maxDurationSec: 4.0,
        maxFrames: 240,
        maxWidth: 240,
        signal: controller.signal,
        onProgress: (p, count) => {
          setExtractProgress(p);
          setExtractFrameCount(count);
        },
      });
      setExtractingVideo(false);
      onScanCaptured(sequence, `Video: ${file.name}`);
    } catch (err: unknown) {
      setExtractingVideo(false);
      if (err instanceof Error && err.name === 'AbortError') return;
      hapticWarning();
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Video karesi çıkarma işlemi başarısız oldu.'
      );
    } finally {
      if (captureAbortRef.current === controller) {
        captureAbortRef.current = null;
      }
    }
  };

  const nyquistHz = liveFps / 2;
  const activeError = localError || errorMessage;
  const controlsDisabled = isProcessing || extractingVideo;
  const activePipelineStep = workerProgress
    ? resolvePipelineStep(workerProgress.stage)
    : 0;

  // Precision SVG circular shutter progress ring metrics
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    isRecording && !continuousLoop
      ? ringCircumference * (1 - captureProgress)
      : ringCircumference;

  return (
    <div className="panel-enter flex flex-1 flex-col bg-canvas text-ink">
      {/* Top Technical Instrument Header */}
      <header className="safe-top border-b border-hairline bg-surface">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`inline-block h-2 w-2 shrink-0 bg-accent ${
                isRecording || isProcessing || continuousLoop ? 'led-active' : ''
              }`}
              aria-hidden="true"
            />
            <h1 className="truncate font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-ink">
              VIBRA // OPTİK TİTREŞİM ÖLÇER
            </h1>
          </div>

          <span className="shrink-0 border border-hairline bg-canvas px-2 py-0.5 font-mono text-[9px] font-medium uppercase tracking-[0.06em] text-muted">
            ÇEVRİMDIŞI · CİHAZ İÇİ
          </span>
        </div>
      </header>

      {/* Minimal Segmented Tab Bar */}
      <nav
        aria-label="Kaynak seçimi"
        className="grid grid-cols-2 border-b border-hairline bg-surface"
      >
        <button
          type="button"
          onClick={() => {
            if (activeTab !== 'camera') hapticTick();
            setLocalError(null);
            onClearError();
            setActiveTab('camera');
          }}
          disabled={controlsDisabled}
          className={`tactile-key relative flex items-center justify-center gap-2 border-r border-hairline px-3 py-2.5 text-xs font-medium ${
            activeTab === 'camera'
              ? 'bg-surface text-ink'
              : 'bg-canvas text-muted hover:text-ink'
          } disabled:opacity-50`}
        >
          <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Canlı Kamera</span>
          {activeTab === 'camera' && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            if (activeTab !== 'gallery') hapticTick();
            setLocalError(null);
            onClearError();
            setActiveTab('gallery');
          }}
          disabled={controlsDisabled}
          className={`tactile-key relative flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium ${
            activeTab === 'gallery'
              ? 'bg-surface text-ink'
              : 'bg-canvas text-muted hover:text-ink'
          } disabled:opacity-50`}
        >
          <Film className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Galeri &amp; Demo</span>
          {activeTab === 'gallery' && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" />
          )}
        </button>
      </nav>

      {/* Active Worker 3-Stage Pipeline Strip */}
      {isProcessing && workerProgress && (
        <div className="border-b border-hairline bg-surface px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="led-active inline-block h-1.5 w-1.5 bg-accent" />
              <span className="font-mono font-semibold uppercase tracking-[0.05em] text-ink">
                {workerProgress.stage}
              </span>
            </div>
            <span className="tabular-mono font-bold text-accent">
              %{workerProgress.percent}
            </span>
          </div>

          <div className="h-[3px] w-full bg-hairline">
            <div
              className="h-full bg-accent transition-[width] duration-150"
              style={{ width: `${workerProgress.percent}%` }}
            />
          </div>

          <div className="mt-2 grid grid-cols-3 gap-1 font-mono text-[9px] uppercase tracking-[0.04em]">
            {[
              { step: 1, label: '01 Hizala' },
              { step: 2, label: '02 Enerji & FFT' },
              { step: 3, label: '03 Büyüt' },
            ].map((item) => (
              <span
                key={item.step}
                className={
                  activePipelineStep === item.step
                    ? 'font-semibold text-accent'
                    : activePipelineStep > item.step
                      ? 'text-ink'
                      : 'text-muted/60'
                }
              >
                {item.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Error Notice Strip */}
      {activeError && (
        <div className="flex items-start justify-between gap-3 border-b border-accent bg-surface px-4 py-2.5 text-xs text-ink">
          <div className="flex items-start gap-2">
            <span className="mt-1 inline-block h-1.5 w-1.5 shrink-0 bg-accent" />
            <span>{activeError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              hapticTick();
              setLocalError(null);
              onClearError();
            }}
            className="shrink-0 font-mono text-[10px] uppercase text-muted hover:text-ink"
          >
            Kapat
          </button>
        </div>
      )}

      {/* TAB 1: CANLI KAMERA */}
      {activeTab === 'camera' && (
        <div className="flex flex-1 flex-col">
          {/* Optical Viewfinder Area */}
          <div className="border-b border-hairline bg-surface p-3">
            <div className="relative overflow-hidden border border-hairline-strong bg-[#141413]">
              {/* Top recording progress line */}
              {(isRecording || radarAnalyzing) && (
                <div className="absolute inset-x-0 top-0 z-30 h-[2.5px] bg-[#141413]/50">
                  <div
                    className="h-full bg-accent transition-[width] duration-75"
                    style={{
                      width: radarAnalyzing
                        ? '100%'
                        : `${Math.round(captureProgress * 100)}%`,
                    }}
                  />
                </div>
              )}

              {cameraStatus === 'denied' || cameraStatus === 'unavailable' ? (
                <div className="flex aspect-[4/3] flex-col items-center justify-center bg-canvas px-6 py-8 text-center">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center border border-hairline bg-surface text-muted">
                    <CameraOff className="h-5 w-5" strokeWidth={1.5} />
                  </div>
                  <p className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
                    {cameraStatus === 'denied'
                      ? 'Kamera İzni Gerekli'
                      : 'Kamera Kullanılamıyor'}
                  </p>
                  <p className="mt-1.5 max-w-[290px] text-xs leading-relaxed text-muted">
                    {cameraErrorDetail}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick();
                        setActiveTab('gallery');
                      }}
                      className="tactile-key border border-accent bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                    >
                      Galeri &amp; Demo Sekmesine Geç
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick();
                        setCameraRetryKey((k) => k + 1);
                      }}
                      className="tactile-key flex items-center gap-1.5 border border-hairline bg-surface px-3 py-2 text-xs font-medium text-ink hover:border-hairline-strong"
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Tekrar Dene</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="relative mx-auto w-full max-h-[356px]"
                  style={{
                    aspectRatio: `${videoDims.w} / ${videoDims.h}`,
                  }}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (v.videoWidth > 0 && v.videoHeight > 0) {
                        setVideoDims({ w: v.videoWidth, h: v.videoHeight });
                      }
                    }}
                    className="block h-full w-full object-contain"
                  />

                  {/* 1.5px Technical Optical Viewfinder Reticle */}
                  <div
                    className="pointer-events-none absolute inset-3 z-10"
                    aria-hidden="true"
                  >
                    <span className="absolute top-0 left-0 h-4 w-4 border-t-[1.5px] border-l-[1.5px] border-[#F6F6F3]/90" />
                    <span className="absolute top-0 right-0 h-4 w-4 border-t-[1.5px] border-r-[1.5px] border-[#F6F6F3]/90" />
                    <span className="absolute bottom-0 left-0 h-4 w-4 border-b-[1.5px] border-l-[1.5px] border-[#F6F6F3]/90" />
                    <span className="absolute bottom-0 right-0 h-4 w-4 border-b-[1.5px] border-r-[1.5px] border-[#F6F6F3]/90" />

                    {/* Center hairline cross */}
                    <span className="absolute top-1/2 left-1/2 h-3.5 w-[1px] -translate-x-1/2 -translate-y-1/2 bg-[#F6F6F3]/45" />
                    <span className="absolute top-1/2 left-1/2 h-[1px] w-3.5 -translate-x-1/2 -translate-y-1/2 bg-[#F6F6F3]/45" />

                    {/* Subtle optical rangefinder scale ticks along bottom edge */}
                    <div className="absolute right-8 bottom-0 left-8 flex items-end justify-between opacity-45">
                      {Array.from({ length: 13 }).map((_, idx) => (
                        <span
                          key={idx}
                          className={`w-[1px] bg-[#F6F6F3] ${
                            idx % 4 === 0 ? 'h-2' : 'h-1'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Top-Right Live FPS / Nyquist Readout */}
                  <div className="pointer-events-none absolute top-2.5 right-2.5 z-20 flex items-center gap-2 border border-[#E2E2DC]/30 bg-[#141413]/85 px-2 py-1 text-[10px] text-[#F6F6F3]">
                    <span className="tabular-mono font-semibold">
                      {liveFps.toFixed(1)} FPS
                    </span>
                    <span className="text-[#6E6D68]">|</span>
                    <span className="tabular-mono text-[#E2E2DC]">
                      NYQ {nyquistHz.toFixed(1)} Hz
                    </span>
                  </div>

                  {/* Top-Left Live Recording / Continuous Loop / Stabilization HUD */}
                  <div className="pointer-events-none absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
                    {(isRecording || continuousLoop) && (
                      <div className="flex items-center gap-1.5 border border-accent bg-[#141413]/85 px-2 py-1 text-[10px] text-[#F6F6F3]">
                        <span className="led-active inline-block h-1.5 w-1.5 bg-accent" />
                        <span className="tabular-mono font-medium uppercase">
                          {radarAnalyzing
                            ? 'ANALİZ'
                            : isRecording
                              ? `KAYIT ${(captureProgress * 3.0).toFixed(1)}s`
                              : `RADAR #${radarCycleCount}`}
                        </span>
                      </div>
                    )}
                    {settings.stabilize && (
                      <div className="border border-[#E2E2DC]/30 bg-[#141413]/80 px-1.5 py-1 font-mono text-[9px] uppercase text-[#E2E2DC]">
                        STAB
                      </div>
                    )}
                  </div>

                  {/* Continuous Loop Auto-Detected Target Bounding Box & Live Hz Label */}
                  {continuousLoop && radarResult && (
                    <div
                      className="pointer-events-none absolute inset-0 z-20"
                      aria-live="polite"
                    >
                      {radarResult.hasVibration ? (
                        <div
                          className="absolute border-[1.5px] border-accent"
                          style={{
                            left: `${radarResult.autoBbox.x * 100}%`,
                            top: `${radarResult.autoBbox.y * 100}%`,
                            width: `${radarResult.autoBbox.w * 100}%`,
                            height: `${radarResult.autoBbox.h * 100}%`,
                          }}
                        >
                          <div className="absolute -top-6 left-0 flex items-center gap-1.5 whitespace-nowrap bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-white">
                            <span className="tabular-mono">
                              {radarResult.dominantFreqHz.toFixed(2)} Hz
                            </span>
                            <span className="tabular-mono text-[9px] opacity-90">
                              · {Math.round(radarResult.rpm)} RPM
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="absolute bottom-3 left-3 border border-[#E2E2DC]/40 bg-[#141413]/85 px-2 py-1 font-mono text-[10px] uppercase text-[#E2E2DC]">
                          Belirgin Titreşim Yok (SNR{' '}
                          {radarResult.snrDb.toFixed(1)} dB)
                        </div>
                      )}
                    </div>
                  )}

                  {/* Camera initializing placeholder */}
                  {cameraStatus === 'initializing' && (
                    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-canvas">
                      <span className="led-active inline-block h-2 w-2 bg-accent" />
                      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                        Optik Sensör Başlatılıyor...
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live Continuous Radar Readout Bar directly below viewfinder */}
            {continuousLoop && radarResult && (
              <div className="mt-2 flex items-center justify-between border border-hairline bg-canvas px-3 py-1.5 text-[11px]">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] uppercase tracking-[0.06em] text-muted">
                    Radar #{radarCycleCount}
                  </span>
                  <span className="tabular-mono font-bold text-ink">
                    {radarResult.hasVibration
                      ? `${radarResult.dominantFreqHz.toFixed(2)} Hz`
                      : '— Hz'}
                  </span>
                </div>
                <div className="tabular-mono flex items-center gap-2 text-[10px] text-muted">
                  <span>{Math.round(radarResult.rpm)} RPM</span>
                  <span>·</span>
                  <span>SNR {radarResult.snrDb.toFixed(1)} dB</span>
                </div>
              </div>
            )}
          </div>

          {/* Subtle calibrated Swiss drafting ruler strip */}
          <div className="swiss-ticks h-1.5 w-full border-b border-hairline bg-canvas" />

          {/* Off-White Tactile Control Console */}
          <div className="safe-bottom flex flex-1 flex-col justify-between gap-4 bg-canvas px-4 pt-4 pb-4">
            {/* Primary Action Row: Big International Orange Circular Scan Button + Continuous Loop Switch */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              {/* Left Readout / Status */}
              <div className="flex flex-col">
                <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-muted">
                  Pencere
                </span>
                <span className="tabular-mono mt-0.5 text-sm font-semibold text-ink">
                  3.0 sn
                </span>
                <span className="tabular-mono text-[10px] text-muted">
                  ≤ {nyquistHz.toFixed(1)} Hz
                </span>
              </div>

              {/* Center Circular International Orange Shutter Button with Precision SVG Ring */}
              <button
                type="button"
                onClick={handleSingleScan}
                disabled={cameraStatus !== 'ready' || controlsDisabled}
                className="tactile-key group relative flex h-[100px] w-[100px] items-center justify-center rounded-full border border-hairline-strong bg-surface p-2 disabled:opacity-45"
                aria-label="3 saniyelik titreşim taraması başlat"
              >
                {/* Precision SVG circular progress sweep */}
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  viewBox="0 0 100 100"
                  aria-hidden="true"
                >
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="#E2E2DC"
                    strokeWidth="2"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="#E84C22"
                    strokeWidth="2.5"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    strokeLinecap="butt"
                  />
                </svg>

                <span
                  className={`flex h-full w-full flex-col items-center justify-center rounded-full transition-colors ${
                    isRecording && !continuousLoop
                      ? 'bg-ink text-white'
                      : 'bg-accent text-white group-hover:bg-accent-hover'
                  }`}
                >
                  <span className="text-[12px] font-semibold tracking-tight">
                    {isRecording && !continuousLoop ? 'Durdur' : 'Tara'}
                  </span>
                  <span className="tabular-mono mt-0.5 text-[10px] opacity-90">
                    {isRecording && !continuousLoop
                      ? `${(captureProgress * 3.0).toFixed(1)} s`
                      : '(3 sn)'}
                  </span>
                </span>
              </button>

              {/* Right Continuous Loop ("Sürekli Döngü") Hardware Toggle */}
              <div className="flex flex-col items-end">
                <button
                  type="button"
                  role="switch"
                  aria-checked={continuousLoop}
                  disabled={
                    cameraStatus !== 'ready' ||
                    controlsDisabled ||
                    (isRecording && !continuousLoop)
                  }
                  onClick={handleToggleContinuous}
                  className="tactile-key flex flex-col items-end gap-1.5 disabled:opacity-45"
                >
                  <span className="flex items-center gap-1 font-mono text-[9px] font-medium uppercase tracking-[0.06em] text-muted">
                    <Repeat className="h-3 w-3" strokeWidth={1.75} />
                    <span>Sürekli Döngü</span>
                  </span>
                  <span
                    className={`relative inline-flex h-6 w-12 items-center border transition-colors ${
                      continuousLoop
                        ? 'border-accent bg-accent'
                        : 'border-hairline-strong bg-surface'
                    }`}
                  >
                    <span
                      className={`pointer-events-none absolute left-1.5 font-mono text-[8px] font-bold ${
                        continuousLoop ? 'text-white/80' : 'text-transparent'
                      }`}
                    >
                      I
                    </span>
                    <span
                      className={`pointer-events-none absolute right-1.5 font-mono text-[8px] font-bold ${
                        continuousLoop ? 'text-transparent' : 'text-muted'
                      }`}
                    >
                      O
                    </span>
                    <span
                      className={`inline-block h-4 w-4 transition-transform ${
                        continuousLoop
                          ? 'translate-x-6.5 bg-white'
                          : 'translate-x-1 bg-ink'
                      }`}
                    />
                  </span>
                  <span className="font-mono text-[9px] uppercase text-muted">
                    {continuousLoop ? 'Radar Açık' : 'Kapalı'}
                  </span>
                </button>
              </div>
            </div>

            {/* Compact Tactile Settings Console */}
            <SettingsStrip
              settings={settings}
              onChange={onSettingsChange}
              disabled={controlsDisabled || isRecording}
            />
          </div>
        </div>
      )}

      {/* TAB 2: GALERİ & DEMO */}
      {activeTab === 'gallery' && (
        <div className="safe-bottom flex flex-1 flex-col gap-3.5 bg-canvas px-4 py-4">
          {/* 60 FPS Video Upload Panel */}
          <section className="border border-hairline bg-surface p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-accent" strokeWidth={1.75} />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
                  Telefondan 60 FPS Video Yükle
                </h2>
              </div>
              <span className="tabular-mono border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-muted">
                ≤ 4 sn / 240 kare
              </span>
            </div>

            <p className="mb-3.5 text-xs leading-relaxed text-muted">
              Canlı tarayıcı kamerası 30 FPS ile sınırlıysa, telefonun kendi
              kamerasıyla çektiğiniz 60 FPS videoyu buradan analiz ederek 30
              Hz&apos;e kadar ölçüm yapabilirsiniz.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={handleVideoFileChange}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => {
                hapticTick();
                fileInputRef.current?.click();
              }}
              disabled={controlsDisabled}
              className="tactile-key flex w-full items-center justify-center gap-2 border border-ink bg-ink px-4 py-3 text-xs font-semibold tracking-wide text-white hover:bg-[#2A2A28] disabled:opacity-50"
            >
              <Film className="h-4 w-4" strokeWidth={1.75} />
              <span>
                {extractingVideo
                  ? 'Video Kareleri Çıkarılıyor...'
                  : 'MP4 / MOV Video Seç'}
              </span>
            </button>

            {extractingVideo && (
              <div className="mt-3 border-t border-hairline pt-2.5">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-mono text-muted">
                    Kareler Çözümleniyor
                  </span>
                  <span className="tabular-mono font-semibold text-accent">
                    {extractFrameCount} kare · %{Math.round(extractProgress * 100)}
                  </span>
                </div>
                <div className="h-[3px] w-full bg-hairline">
                  <div
                    className="h-full bg-accent transition-[width] duration-75"
                    style={{ width: `${Math.round(extractProgress * 100)}%` }}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Compact Tactile Settings Console */}
          <SettingsStrip
            settings={settings}
            onChange={onSettingsChange}
            disabled={controlsDisabled}
          />

          {/* Zero-Risk Synthetic Verification Section */}
          <section className="border border-hairline bg-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-accent" strokeWidth={1.75} />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
                  Sentetik Doğrulama (60 FPS · 0.5 px)
                </h2>
              </div>
              <span className="font-mono text-[9px] uppercase text-muted">
                Kalibrasyon
              </span>
            </div>

            <p className="mb-3 text-xs leading-relaxed text-muted">
              Bilinen frekansta alt-piksel titreşim içeren sentetik görüntü
              üretir, DSP motorunun doğruluk hatasını anında test eder.
            </p>

            <div className="grid grid-cols-2 gap-2">
              {SYNTHETIC_PRESETS.map((freq) => (
                <button
                  key={freq}
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => {
                    hapticShutter();
                    setLocalError(null);
                    onClearError();
                    onRunSynthetic(freq);
                  }}
                  className="tactile-key group flex flex-col items-start border border-hairline bg-canvas px-3 py-2.5 text-left hover:border-accent hover:bg-surface disabled:opacity-50"
                >
                  <div className="flex w-full items-baseline justify-between">
                    <span className="tabular-mono text-base font-bold text-ink group-hover:text-accent">
                      {freq.toFixed(1)} Hz
                    </span>
                    <span className="font-mono text-[9px] uppercase text-accent">
                      Test →
                    </span>
                  </div>
                  <span className="tabular-mono mt-0.5 text-[10px] text-muted">
                    {Math.round(freq * 60)} RPM · 180 kare
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Compact Swiss Reference Band Card */}
          <section className="border border-hairline bg-surface px-4 py-3">
            <div className="mb-2 flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-muted" strokeWidth={1.75} />
              <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-muted">
                Tipik Mekanik Referans Aralıkları
              </span>
            </div>
            <div className="grid grid-cols-3 divide-x divide-hairline border border-hairline bg-canvas text-center">
              {REFERENCE_BANDS.map((item) => (
                <div key={item.label} className="px-2 py-2">
                  <div className="tabular-mono text-[11px] font-semibold text-ink">
                    {item.range}
                  </div>
                  <div className="mt-0.5 truncate text-[9px] text-muted">
                    {item.label}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

interface SettingsStripProps {
  settings: ScanSettings;
  onChange: (next: ScanSettings) => void;
  disabled: boolean;
}

function SettingsStrip({ settings, onChange, disabled }: SettingsStripProps) {
  return (
    <div className="border border-hairline bg-surface">
      <div className="flex items-center justify-between border-b border-hairline px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal
            className="h-3 w-3 text-muted"
            strokeWidth={1.75}
          />
          <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-muted">
            DSP Parametreleri
          </span>
        </div>
        <span className="tabular-mono font-mono text-[9px] text-muted">
          {settings.method === 'phase' ? 'RIESZ' : 'EULER'} · {settings.alpha}x
        </span>
      </div>

      <div className="grid grid-cols-[1fr_1.18fr_auto] divide-x divide-hairline">
        {/* Method: Faz / Euler */}
        <div className="p-2">
          <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
            Yöntem
          </div>
          <div className="grid grid-cols-2 border border-hairline">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (settings.method !== 'phase') hapticTick();
                onChange({ ...settings, method: 'phase' });
              }}
              className={`tactile-key py-1.5 text-[11px] font-medium ${
                settings.method === 'phase'
                  ? 'bg-ink text-white'
                  : 'bg-canvas text-muted hover:text-ink'
              } disabled:opacity-50`}
            >
              Faz
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (settings.method !== 'euler') hapticTick();
                onChange({ ...settings, method: 'euler' });
              }}
              className={`tactile-key border-l border-hairline py-1.5 text-[11px] font-medium ${
                settings.method === 'euler'
                  ? 'bg-ink text-white'
                  : 'bg-canvas text-muted hover:text-ink'
              } disabled:opacity-50`}
            >
              Euler
            </button>
          </div>
        </div>

        {/* Alpha Magnification: 10x · 20x · 30x */}
        <div className="p-2">
          <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
            Büyütme (α)
          </div>
          <div className="grid grid-cols-3 border border-hairline">
            {ALPHA_OPTIONS.map((a, idx) => (
              <button
                key={a}
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (settings.alpha !== a) hapticTick();
                  onChange({ ...settings, alpha: a });
                }}
                className={`tactile-key tabular-mono py-1.5 text-[11px] font-medium ${
                  idx > 0 ? 'border-l border-hairline' : ''
                } ${
                  settings.alpha === a
                    ? 'bg-accent text-white'
                    : 'bg-canvas text-muted hover:text-ink'
                } disabled:opacity-50`}
              >
                {a}x
              </button>
            ))}
          </div>
        </div>

        {/* Hand Stabilization Toggle */}
        <div className="flex flex-col items-center justify-between px-2.5 py-2">
          <span className="font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
            El Sabitleme
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.stabilize}
            disabled={disabled}
            onClick={() => {
              hapticTick();
              onChange({ ...settings, stabilize: !settings.stabilize });
            }}
            className="tactile-key mt-1 flex items-center disabled:opacity-50"
          >
            <span
              className={`relative inline-flex h-6 w-10 items-center border transition-colors ${
                settings.stabilize
                  ? 'border-accent bg-accent'
                  : 'border-hairline-strong bg-canvas'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transition-transform ${
                  settings.stabilize
                    ? 'translate-x-4.5 bg-white'
                    : 'translate-x-0.5 bg-ink'
                }`}
              />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
