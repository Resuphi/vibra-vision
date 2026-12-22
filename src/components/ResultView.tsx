import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  GitCompareArrows,
  RotateCcw,
} from 'lucide-react';
import type { MagnifyMethod } from '../dsp/magnifier';
import type { AnalysisResult, FrameSequence } from '../dsp/types';
import { hapticTick } from '../utils/haptics';
import type { CompareMethodsResponse } from '../workers/dsp.worker';
import { AnalysisCharts } from './AnalysisCharts';
import { CanvasLoopPlayer } from './CanvasLoopPlayer';
import type { WorkerProgressState } from './LiveScannerView';

export interface ScanResultPayload {
  sourceLabel: string;
  analysis: AnalysisResult;
  originalSequence: FrameSequence;
  magnifiedSequence: FrameSequence;
  method: MagnifyMethod;
  alpha: number;
  magnifyTimeMs: number;
  totalProcessingTimeMs: number;
  syntheticMeta?: {
    targetFreqHz: number;
    errorPercent: number;
  };
  comparison?: CompareMethodsResponse;
}

interface ResultViewProps {
  data: ScanResultPayload;
  isComparing: boolean;
  workerProgress: WorkerProgressState | null;
  onBack: () => void;
  onCompareMethods: () => void;
}

function getSignalQualityLabel(analysis: AnalysisResult): string {
  if (!analysis.hasVibration) return 'Zayıf Sinyal';
  if (analysis.snrDb >= 15) return 'Yüksek Güven';
  if (analysis.snrDb >= 8) return 'Net Sinyal';
  return 'Orta Güven';
}

export function ResultView({
  data,
  isComparing,
  workerProgress,
  onBack,
  onCompareMethods,
}: ResultViewProps) {
  const {
    analysis,
    originalSequence,
    magnifiedSequence,
    method,
    alpha,
    sourceLabel,
    syntheticMeta,
    totalProcessingTimeMs,
    comparison,
  } = data;

  const periodMs =
    analysis.dominantFreqHz > 0.05 ? 1000 / analysis.dominantFreqHz : 0;
  const freqScaleRatio =
    analysis.nyquistHz > 0
      ? Math.max(0, Math.min(1, analysis.dominantFreqHz / analysis.nyquistHz))
      : 0;
  const qualityLabel = getSignalQualityLabel(analysis);

  return (
    <div className="panel-enter flex flex-1 flex-col bg-canvas text-ink">
      {/* Top Bar */}
      <header className="safe-top sticky top-0 z-30 border-b border-hairline bg-surface">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => {
              hapticTick();
              onBack();
            }}
            className="tactile-key flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-ink hover:text-accent"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Yeni Tarama</span>
          </button>

          <span className="truncate font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
            {sourceLabel}
          </span>
        </div>
      </header>

      {/* Main Scrollable Analysis Flow */}
      <div className="safe-bottom flex flex-1 flex-col gap-3 p-4">
        {/* 1. Primary Measurement Card */}
        <section className="border border-hairline bg-surface">
          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
                Baskın Titreşim Frekansı
              </span>

              {syntheticMeta ? (
                <span className="tabular-mono border border-accent bg-canvas px-2 py-0.5 text-[10px] font-semibold text-accent">
                  Hedef: {syntheticMeta.targetFreqHz.toFixed(2)} Hz · Hata: %
                  {syntheticMeta.errorPercent.toFixed(2)}
                </span>
              ) : (
                <span
                  className={`flex items-center gap-1 font-mono text-[10px] font-semibold uppercase ${
                    analysis.hasVibration ? 'text-accent' : 'text-muted'
                  }`}
                >
                  {analysis.hasVibration ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                      <span>{qualityLabel}</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3 w-3" strokeWidth={2} />
                      <span>{qualityLabel}</span>
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="mt-2.5 flex items-baseline justify-between gap-3">
              <div className="flex items-baseline">
                <span className="tabular-mono text-[40px] leading-none font-bold tracking-tight text-ink">
                  {analysis.dominantFreqHz.toFixed(2)}
                </span>
                <span className="ml-1.5 font-mono text-sm font-medium text-muted">
                  Hz
                </span>
              </div>

              <div className="text-right">
                <div>
                  <span className="tabular-mono text-xl font-semibold text-ink">
                    {Math.round(analysis.rpm)}
                  </span>
                  <span className="ml-1 font-mono text-[11px] text-muted">
                    RPM
                  </span>
                </div>
                {periodMs > 0 && (
                  <div className="tabular-mono text-[10px] text-muted">
                    T = {periodMs.toFixed(1)} ms
                  </div>
                )}
              </div>
            </div>

            {/* Calibrated Swiss Linear Frequency Scale (0 Hz -> Nyquist) */}
            <div className="mt-4">
              <div className="relative h-4 border border-hairline bg-surface-subtle">
                <div className="swiss-ticks absolute inset-0 opacity-90" />
                <div
                  className="absolute inset-y-0 left-0 bg-ink/8"
                  style={{ width: `${freqScaleRatio * 100}%` }}
                />
                <div
                  className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-accent"
                  style={{ left: `${freqScaleRatio * 100}%` }}
                />
              </div>
              <div className="tabular-mono mt-1 flex items-center justify-between text-[9px] text-muted">
                <span>0 Hz</span>
                <span>{(analysis.nyquistHz * 0.5).toFixed(1)} Hz</span>
                <span>Nyquist {analysis.nyquistHz.toFixed(1)} Hz</span>
              </div>
            </div>
          </div>

          {/* Low-Signal Guidance Band */}
          {!analysis.hasVibration && (
            <div className="flex items-start gap-2 border-t border-hairline bg-canvas px-4 py-2.5 text-[11px] leading-relaxed text-muted">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
                strokeWidth={1.75}
              />
              <span>
                Belirgin bir periyodik titreşim sinyali algılanmadı (SNR{' '}
                <strong className="tabular-mono text-ink">
                  {analysis.snrDb.toFixed(1)} dB
                </strong>
                ). Nesneye daha fazla yaklaşın, telefonu sabitleyin veya
                büyütme katsayısını (α) artırıp tekrar tarayın.
              </span>
            </div>
          )}

          {/* 3-Column Hairline Technical Grid */}
          <div className="grid grid-cols-3 divide-x divide-hairline border-t border-hairline bg-surface">
            <div className="p-2.5">
              <div className="font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
                FPS &amp; Nyquist
              </div>
              <div className="tabular-mono mt-1 text-[11px] font-semibold text-ink">
                {analysis.fps.toFixed(1)} FPS
              </div>
              <div className="tabular-mono text-[10px] text-muted">
                ≤ {analysis.nyquistHz.toFixed(1)} Hz
              </div>
            </div>

            <div className="p-2.5">
              <div className="font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
                Yöntem &amp; Büyütme
              </div>
              <div className="tabular-mono mt-1 text-[11px] font-semibold text-ink">
                {method === 'phase' ? 'Faz (Riesz)' : 'Euler'}
              </div>
              <div className="tabular-mono text-[10px] text-muted">
                α = {alpha}x
              </div>
            </div>

            <div className="p-2.5">
              <div className="font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
                SNR &amp; Süre
              </div>
              <div className="tabular-mono mt-1 text-[11px] font-semibold text-ink">
                {analysis.snrDb.toFixed(1)} dB
              </div>
              <div className="tabular-mono text-[10px] text-muted">
                {(totalProcessingTimeMs / 1000).toFixed(2)} sn
              </div>
            </div>
          </div>
        </section>

        {/* 2. Synchronized Canvas Loop Video Player */}
        <CanvasLoopPlayer
          originalSequence={originalSequence}
          magnifiedSequence={magnifiedSequence}
          autoBbox={analysis.autoBbox}
          dominantFreqHz={analysis.dominantFreqHz}
          hasVibration={analysis.hasVibration}
        />

        {/* 3. High-DPI Publication-Grade Analysis Charts + PNG Report Export */}
        <AnalysisCharts
          analysis={analysis}
          originalSequence={originalSequence}
          sourceLabel={sourceLabel}
          method={method}
          alpha={alpha}
          syntheticMeta={syntheticMeta}
        />

        {/* 4. Euler vs Faz (Riesz) Comparison Section */}
        <section className="border border-hairline bg-surface">
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2.5">
            <div className="flex items-center gap-1.5">
              <GitCompareArrows
                className="h-3.5 w-3.5 text-accent"
                strokeWidth={1.75}
              />
              <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink">
                Yöntem Karşılaştırması (Euler vs Faz)
              </h3>
            </div>

            {!comparison && (
              <button
                type="button"
                disabled={isComparing}
                onClick={() => {
                  hapticTick();
                  onCompareMethods();
                }}
                className="tactile-key border border-ink bg-ink px-2.5 py-1 font-mono text-[10px] font-semibold uppercase text-white hover:bg-[#2A2A28] disabled:opacity-50"
              >
                {isComparing ? 'Hesaplanıyor...' : 'Euler vs Faz Karşılaştır'}
              </button>
            )}
          </div>

          {isComparing && workerProgress && (
            <div className="border-b border-hairline bg-canvas px-3 py-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-mono text-ink">
                  {workerProgress.stage}
                </span>
                <span className="tabular-mono font-semibold text-accent">
                  %{workerProgress.percent}
                </span>
              </div>
              <div className="h-[3px] w-full bg-hairline">
                <div
                  className="h-full bg-accent transition-[width] duration-150"
                  style={{ width: `${workerProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {!comparison && !isComparing && (
            <div className="px-3 py-3 text-xs leading-relaxed text-muted">
              Aynı kare dizisi üzerinde hem klasik{' '}
              <strong className="text-ink">Eulerian</strong> hem de{' '}
              <strong className="text-ink">Riesz Faz</strong> büyütme
              algoritmalarını çalıştırarak baskın frekans, SNR, işlem süresi ve
              görüntü kalitesini yan yana kıyaslayın.
            </div>
          )}

          {comparison && (
            <div className="flex flex-col">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-hairline bg-canvas font-mono text-[9px] uppercase tracking-[0.05em] text-muted">
                      <th className="px-3 py-2 font-semibold">Yöntem</th>
                      <th className="px-2 py-2 text-right font-semibold">
                        Frekans
                      </th>
                      <th className="px-2 py-2 text-right font-semibold">
                        SNR
                      </th>
                      <th className="px-3 py-2 text-right font-semibold">
                        Süre
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    <tr>
                      <td className="px-3 py-2 font-medium text-ink">
                        <span className="mr-1.5 inline-block h-1.5 w-1.5 bg-accent align-middle" />
                        <span>Faz (Riesz)</span>
                        {comparison.phase.snrDb >= comparison.euler.snrDb && (
                          <span className="ml-1.5 border border-accent px-1 py-0.5 font-mono text-[8px] font-semibold text-accent">
                            +SNR
                          </span>
                        )}
                      </td>
                      <td className="tabular-mono px-2 py-2 text-right font-semibold text-ink">
                        {comparison.phase.dominantFreqHz.toFixed(2)} Hz
                      </td>
                      <td className="tabular-mono px-2 py-2 text-right text-ink">
                        {comparison.phase.snrDb.toFixed(1)} dB
                      </td>
                      <td className="tabular-mono px-3 py-2 text-right text-muted">
                        {Math.round(comparison.phase.processingTimeMs)} ms
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-medium text-ink">
                        <span className="mr-1.5 inline-block h-1.5 w-1.5 bg-ink align-middle" />
                        <span>Euler (Doğrusal)</span>
                        {comparison.euler.processingTimeMs <
                          comparison.phase.processingTimeMs && (
                          <span className="ml-1.5 border border-hairline-strong px-1 py-0.5 font-mono text-[8px] font-semibold text-muted">
                            HIZLI
                          </span>
                        )}
                      </td>
                      <td className="tabular-mono px-2 py-2 text-right font-semibold text-ink">
                        {comparison.euler.dominantFreqHz.toFixed(2)} Hz
                      </td>
                      <td className="tabular-mono px-2 py-2 text-right text-ink">
                        {comparison.euler.snrDb.toFixed(1)} dB
                      </td>
                      <td className="tabular-mono px-3 py-2 text-right text-muted">
                        {Math.round(comparison.euler.processingTimeMs)} ms
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="border-t border-hairline bg-canvas p-2.5">
                <CanvasLoopPlayer
                  originalSequence={comparison.euler.magnifiedSequence}
                  magnifiedSequence={comparison.phase.magnifiedSequence}
                  leftLabel="Euler"
                  rightLabel="Faz (Riesz)"
                  initialMode="split"
                  defaultShowBox={false}
                />
              </div>
            </div>
          )}
        </section>

        {/* 5. Bottom New Scan Action Button */}
        <button
          type="button"
          onClick={() => {
            hapticTick();
            onBack();
          }}
          className="tactile-key mt-1 mb-2 flex w-full items-center justify-center gap-2 border border-accent bg-accent px-4 py-3 text-xs font-semibold uppercase tracking-[0.06em] text-white hover:bg-accent-hover"
        >
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
          <span>Yeni Tarama</span>
        </button>
      </div>
    </div>
  );
}
