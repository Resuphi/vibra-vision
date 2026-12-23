import { Check, Download, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MagnifyMethod } from '../dsp/magnifier';
import type { AnalysisResult, FrameSequence } from '../dsp/types';
import { hapticSuccess, hapticTick } from '../utils/haptics';
import { exportCanvasAsPng, isNativeApp } from '../utils/native';

interface AnalysisChartsProps {
  analysis: AnalysisResult;
  originalSequence: FrameSequence;
  sourceLabel: string;
  method: MagnifyMethod;
  alpha: number;
  syntheticMeta?: {
    targetFreqHz: number;
    errorPercent: number;
  };
}

const CHART_BG = '#FAF9F6';
const GRID_COLOR = '#E5E4DF';
const AXIS_COLOR = '#C9C9C1';
const INK_COLOR = '#141413';
const MUTED_COLOR = '#6E6D68';
const ACCENT_COLOR = '#E84C22';
const MONO_FONT = '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace';

/**
 * Draw the 2D Vibration Energy Heatmap over the first grayscale video frame,
 * including the auto-detected target bounding box.
 */
function drawEnergyMapChart(
  ctx: CanvasRenderingContext2D,
  boxW: number,
  boxH: number,
  analysis: AnalysisResult,
  originalSequence: FrameSequence
): void {
  const { width: fw, height: fh, frames } = originalSequence;
  const firstFrame = frames[0];

  ctx.fillStyle = CHART_BG;
  ctx.fillRect(0, 0, boxW, boxH);

  if (!firstFrame || fw === 0 || fh === 0) return;

  const pad = 10;
  const legendH = 20;
  const availW = boxW - pad * 2;
  const availH = boxH - pad * 2 - legendH;
  const scale = Math.min(availW / fw, availH / fh);
  const drawW = Math.round(fw * scale);
  const drawH = Math.round(fh * scale);
  const drawX = Math.round((boxW - drawW) / 2);
  const drawY = pad + Math.round((availH - drawH) / 2);

  const off = document.createElement('canvas');
  off.width = fw;
  off.height = fh;
  const offCtx = off.getContext('2d');
  if (!offCtx) return;

  const img = offCtx.createImageData(fw, fh);
  const out = img.data;
  const energy = analysis.energyMap;
  const pixelCount = fw * fh;

  const sorted = Float32Array.from(energy).sort();
  const floorE = sorted[Math.floor(pixelCount * 0.5)] ?? 0;
  const maxE = sorted[pixelCount - 1] ?? 1;
  const rangeE = Math.max(maxE - floorE, 1e-4);

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const gray =
      0.299 * firstFrame[p] +
      0.587 * firstFrame[p + 1] +
      0.114 * firstFrame[p + 2];
    const base = gray * 0.78 + 20;

    const rawNorm = (energy[i] - floorE) / rangeE;
    const clamped = rawNorm <= 0.12 ? 0 : Math.min(1, (rawNorm - 0.12) / 0.88);
    const intensity = Math.pow(clamped, 0.85);

    const overlayR = 232 + (1 - intensity) * 20;
    const overlayG = 76 + (1 - intensity) * 110;
    const overlayB = 34 * (1 - intensity * 0.5);
    const a = intensity * 0.82;

    out[p] = Math.round(base * (1 - a) + overlayR * a);
    out[p + 1] = Math.round(base * (1 - a) + overlayG * a);
    out[p + 2] = Math.round(base * (1 - a) + overlayB * a);
    out[p + 3] = 255;
  }

  offCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, drawX, drawY, drawW, drawH);

  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth = 1;
  ctx.strokeRect(drawX + 0.5, drawY + 0.5, drawW - 1, drawH - 1);

  const b = analysis.autoBbox;
  const bx = drawX + b.x * drawW;
  const by = drawY + b.y * drawH;
  const bw = b.w * drawW;
  const bh = b.h * drawH;
  const corner = Math.max(6, Math.min(12, Math.min(bw, bh) * 0.25));

  ctx.strokeStyle = ACCENT_COLOR;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.moveTo(bx, by + corner);
  ctx.lineTo(bx, by);
  ctx.lineTo(bx + corner, by);
  ctx.moveTo(bx + bw - corner, by);
  ctx.lineTo(bx + bw, by);
  ctx.lineTo(bx + bw, by + corner);
  ctx.moveTo(bx, by + bh - corner);
  ctx.lineTo(bx, by + bh);
  ctx.lineTo(bx + corner, by + bh);
  ctx.moveTo(bx + bw - corner, by + bh);
  ctx.lineTo(bx + bw, by + bh);
  ctx.lineTo(bx + bw, by + bh - corner);
  ctx.stroke();

  const tagText = analysis.hasVibration
    ? `${analysis.dominantFreqHz.toFixed(2)} Hz`
    : 'ROI';
  ctx.font = `600 10px ${MONO_FONT}`;
  const tw = ctx.measureText(tagText).width + 8;
  const tagX = Math.max(drawX, Math.min(bx, drawX + drawW - tw));
  const tagY = Math.max(drawY + 2, by - 16);
  ctx.fillStyle = ACCENT_COLOR;
  ctx.fillRect(tagX, tagY, tw, 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(tagText, tagX + 4, tagY + 7);

  // Centered full-width colorbar legend (never overlaps on narrow portrait frames)
  const legY = boxH - legendH + 4;
  ctx.font = `500 9.5px ${MONO_FONT}`;
  const lowLabel = 'Düşük';
  const highLabel = 'Yüksek RMS';
  const lowW = ctx.measureText(lowLabel).width;
  const highW = ctx.measureText(highLabel).width;
  const gap = 8;
  const barW = Math.max(
    48,
    Math.min(130, boxW - pad * 2 - lowW - highW - gap * 2)
  );
  const groupW = lowW + gap + barW + gap + highW;
  const startX = Math.max(pad, Math.round((boxW - groupW) / 2));
  const barX = startX + lowW + gap;

  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, '#D9D8D2');
  grad.addColorStop(0.5, '#F2A354');
  grad.addColorStop(1, ACCENT_COLOR);

  ctx.fillStyle = MUTED_COLOR;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(lowLabel, startX, legY + 5);

  ctx.fillStyle = grad;
  ctx.fillRect(barX, legY + 2, barW, 6);
  ctx.strokeStyle = AXIS_COLOR;
  ctx.lineWidth = 0.75;
  ctx.strokeRect(barX, legY + 2, barW, 6);

  ctx.fillStyle = MUTED_COLOR;
  ctx.fillText(highLabel, barX + barW + gap, legY + 5);
}

/**
 * Draw the bandpass-filtered normalized temporal vibration waveform (s vs amplitude).
 */
function drawTimeSignalChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  analysis: AnalysisResult
): void {
  ctx.fillStyle = CHART_BG;
  ctx.fillRect(0, 0, w, h);

  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const sig = analysis.timeSignal;
  const n = sig.length;
  const durationSec = n > 1 ? (n - 1) / analysis.fps : 1;

  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    ctx.moveTo(padL, Math.round(y) + 0.5);
    ctx.lineTo(padL + plotW, Math.round(y) + 0.5);
  }
  const xTicks = 4;
  for (let i = 0; i <= xTicks; i++) {
    const x = padL + (plotW * i) / xTicks;
    ctx.moveTo(Math.round(x) + 0.5, padT);
    ctx.lineTo(Math.round(x) + 0.5, padT + plotH);
  }
  ctx.stroke();

  const midY = padT + plotH / 2;
  ctx.strokeStyle = AXIS_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, Math.round(midY) + 0.5);
  ctx.lineTo(padL + plotW, Math.round(midY) + 0.5);
  ctx.stroke();

  ctx.fillStyle = MUTED_COLOR;
  ctx.font = `500 9px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('+1.0', padL - 6, padT + 2);
  ctx.fillText('0.0', padL - 6, midY);
  ctx.fillText('-1.0', padL - 6, padT + plotH - 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i <= xTicks; i++) {
    const tVal = (durationSec * i) / xTicks;
    const x = padL + (plotW * i) / xTicks;
    ctx.fillText(`${tVal.toFixed(1)}s`, x, padT + plotH + 6);
  }

  if (n < 2) return;

  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(sig[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const norm = maxAbs > 1e-8 ? 1 / maxAbs : 1;

  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = padL + (i / (n - 1)) * plotW;
    const y = midY - sig[i] * norm * (plotH * 0.44);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/**
 * Draw the one-sided FFT magnitude spectrum (0 Hz to Nyquist Hz)
 * with International Orange peak marker and dashed Nyquist line.
 */
function drawFftSpectrumChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  analysis: AnalysisResult
): void {
  ctx.fillStyle = CHART_BG;
  ctx.fillRect(0, 0, w, h);

  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const { fftFreqs, fftMagnitudes, nyquistHz, dominantFreqHz, hasVibration } =
    analysis;

  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    ctx.moveTo(padL, Math.round(y) + 0.5);
    ctx.lineTo(padL + plotW, Math.round(y) + 0.5);
  }
  const freqTicks = 5;
  for (let i = 0; i <= freqTicks; i++) {
    const x = padL + (plotW * i) / freqTicks;
    ctx.moveTo(Math.round(x) + 0.5, padT);
    ctx.lineTo(Math.round(x) + 0.5, padT + plotH);
  }
  ctx.stroke();

  ctx.fillStyle = MUTED_COLOR;
  ctx.font = `500 9px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('1.0', padL - 6, padT + 2);
  ctx.fillText('0.5', padL - 6, padT + plotH / 2);
  ctx.fillText('0.0', padL - 6, padT + plotH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i <= freqTicks; i++) {
    const fVal = (nyquistHz * i) / freqTicks;
    const x = padL + (plotW * i) / freqTicks;
    ctx.fillText(`${fVal.toFixed(0)} Hz`, x, padT + plotH + 6);
  }

  const nyqX = padL + plotW;
  ctx.save();
  ctx.strokeStyle = MUTED_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(Math.round(nyqX) + 0.5, padT);
  ctx.lineTo(Math.round(nyqX) + 0.5, padT + plotH);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = MUTED_COLOR;
  ctx.font = `500 8.5px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`Nyquist ${nyquistHz.toFixed(1)} Hz`, nyqX - 4, padT + 2);

  if (fftFreqs.length < 2 || fftMagnitudes.length < 2 || nyquistHz <= 0) return;

  let maxMag = 0;
  for (let i = 1; i < fftMagnitudes.length; i++) {
    if (fftMagnitudes[i] > maxMag) maxMag = fftMagnitudes[i];
  }
  const invMax = maxMag > 1e-12 ? 1 / maxMag : 1;

  ctx.fillStyle = 'rgba(20, 20, 19, 0.06)';
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH);
  for (let i = 0; i < fftFreqs.length; i++) {
    const f = fftFreqs[i];
    if (f > nyquistHz) break;
    const x = padL + (f / nyquistHz) * plotW;
    const y = padT + plotH - fftMagnitudes[i] * invMax * (plotH * 0.88);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < fftFreqs.length; i++) {
    const f = fftFreqs[i];
    if (f > nyquistHz) break;
    const x = padL + (f / nyquistHz) * plotW;
    const y = padT + plotH - fftMagnitudes[i] * invMax * (plotH * 0.88);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  if (dominantFreqHz > 0 && dominantFreqHz <= nyquistHz) {
    let nearestIdx = 1;
    let bestDist = Infinity;
    for (let i = 1; i < fftFreqs.length; i++) {
      const d = Math.abs(fftFreqs[i] - dominantFreqHz);
      if (d < bestDist) {
        bestDist = d;
        nearestIdx = i;
      }
    }
    const peakNorm = fftMagnitudes[nearestIdx] * invMax;
    const px = padL + (dominantFreqHz / nyquistHz) * plotW;
    const py = padT + plotH - peakNorm * (plotH * 0.88);

    ctx.strokeStyle = 'rgba(232, 76, 34, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = hasVibration ? ACCENT_COLOR : MUTED_COLOR;
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fill();

    const label = `${dominantFreqHz.toFixed(2)} Hz`;
    ctx.font = `600 10px ${MONO_FONT}`;
    const lw = ctx.measureText(label).width + 8;
    const lx =
      px + lw + 6 > padL + plotW ? Math.max(padL + 2, px - lw - 6) : px + 6;
    const ly = Math.max(padT + 2, py - 8);

    ctx.fillStyle = hasVibration ? ACCENT_COLOR : MUTED_COLOR;
    ctx.fillRect(lx, ly, lw, 15);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 4, ly + 7.5);
  }
}

function setupHighDpiCanvas(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number
): CanvasRenderingContext2D | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function AnalysisCharts({
  analysis,
  originalSequence,
  sourceLabel,
  method,
  alpha,
  syntheticMeta,
}: AnalysisChartsProps) {
  const energyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [exportState, setExportState] = useState<'idle' | 'busy' | 'done'>(
    'idle'
  );

  const native = isNativeApp();

  useEffect(() => {
    const renderAll = () => {
      if (energyCanvasRef.current) {
        const w = energyCanvasRef.current.clientWidth || 360;
        const h = 190;
        const ctx = setupHighDpiCanvas(energyCanvasRef.current, w, h);
        if (ctx) drawEnergyMapChart(ctx, w, h, analysis, originalSequence);
      }
      if (timeCanvasRef.current) {
        const w = timeCanvasRef.current.clientWidth || 360;
        const h = 136;
        const ctx = setupHighDpiCanvas(timeCanvasRef.current, w, h);
        if (ctx) drawTimeSignalChart(ctx, w, h, analysis);
      }
      if (fftCanvasRef.current) {
        const w = fftCanvasRef.current.clientWidth || 360;
        const h = 152;
        const ctx = setupHighDpiCanvas(fftCanvasRef.current, w, h);
        if (ctx) drawFftSpectrumChart(ctx, w, h, analysis);
      }
    };

    renderAll();
    window.addEventListener('resize', renderAll);
    return () => window.removeEventListener('resize', renderAll);
  }, [analysis, originalSequence]);

  const handleDownloadReportPng = async () => {
    if (exportState === 'busy') return;
    hapticTick();
    setExportState('busy');

    try {
      const reportW = 920;
      const reportH = 1320;
      const canvas = document.createElement('canvas');
      canvas.width = reportW;
      canvas.height = reportH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, reportW, reportH);

      const margin = 40;
      const innerW = reportW - margin * 2;

      ctx.fillStyle = ACCENT_COLOR;
      ctx.fillRect(margin, margin, 10, 10);

      ctx.fillStyle = INK_COLOR;
      ctx.font = `700 18px ${MONO_FONT}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(
        'VIBRA // OPTİK TİTREŞİM ÖLÇÜM RAPORU',
        margin + 18,
        margin - 3
      );

      ctx.fillStyle = MUTED_COLOR;
      ctx.font = `500 12px ${MONO_FONT}`;
      ctx.textAlign = 'right';
      const stamp = new Date().toLocaleString('tr-TR');
      ctx.fillText(`${sourceLabel} · ${stamp}`, reportW - margin, margin);

      ctx.strokeStyle = '#E2E2DC';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(margin, margin + 28);
      ctx.lineTo(reportW - margin, margin + 28);
      ctx.stroke();

      const sumY = margin + 44;
      const sumH = 112;
      ctx.fillStyle = '#F6F6F3';
      ctx.fillRect(margin, sumY, innerW, sumH);
      ctx.strokeStyle = '#E2E2DC';
      ctx.strokeRect(margin, sumY, innerW, sumH);

      ctx.fillStyle = MUTED_COLOR;
      ctx.font = `600 11px ${MONO_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('BASKIN FREKANS', margin + 20, sumY + 16);

      ctx.fillStyle = INK_COLOR;
      ctx.font = `700 38px ${MONO_FONT}`;
      ctx.fillText(
        `${analysis.dominantFreqHz.toFixed(2)} Hz`,
        margin + 20,
        sumY + 38
      );

      ctx.fillStyle = ACCENT_COLOR;
      ctx.font = `600 18px ${MONO_FONT}`;
      ctx.fillText(`${Math.round(analysis.rpm)} RPM`, margin + 275, sumY + 52);

      const metaX = margin + 470;
      ctx.fillStyle = INK_COLOR;
      ctx.font = `500 13px ${MONO_FONT}`;
      ctx.fillText(
        `FPS / Nyquist : ${analysis.fps.toFixed(1)} FPS · ${analysis.nyquistHz.toFixed(1)} Hz`,
        metaX,
        sumY + 20
      );
      ctx.fillText(
        `SNR / Durum   : ${analysis.snrDb.toFixed(1)} dB · ${analysis.hasVibration ? 'TİTREŞİM VAR' : 'ZAYIF SİNYAL'}`,
        metaX,
        sumY + 44
      );
      ctx.fillText(
        `Yöntem / α    : ${method === 'phase' ? 'Riesz Faz' : 'Euler'} · ${alpha}x`,
        metaX,
        sumY + 68
      );
      if (syntheticMeta) {
        ctx.fillStyle = ACCENT_COLOR;
        ctx.fillText(
          `Sentetik Hedef: ${syntheticMeta.targetFreqHz.toFixed(2)} Hz (Hata %${syntheticMeta.errorPercent.toFixed(2)})`,
          metaX,
          sumY + 90
        );
      }

      const drawSection = (
        title: string,
        yTop: number,
        chartH: number,
        renderFn: (c: CanvasRenderingContext2D, cw: number, ch: number) => void
      ) => {
        ctx.fillStyle = INK_COLOR;
        ctx.font = `700 13px ${MONO_FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(title, margin, yTop);

        const boxY = yTop + 22;
        ctx.save();
        ctx.translate(margin, boxY);
        renderFn(ctx, innerW, chartH);
        ctx.restore();

        ctx.strokeStyle = '#E2E2DC';
        ctx.lineWidth = 1;
        ctx.strokeRect(margin, boxY, innerW, chartH);
      };

      drawSection(
        '01 // TİTREŞİM ENERJİ HARİTASI (2B RMS)',
        sumY + sumH + 28,
        370,
        (c, cw, ch) => drawEnergyMapChart(c, cw, ch, analysis, originalSequence)
      );
      drawSection(
        '02 // ZAMANSAL TİTREŞİM SİNYALİ (BANT GEÇİREN)',
        sumY + sumH + 436,
        260,
        (c, cw, ch) => drawTimeSignalChart(c, cw, ch, analysis)
      );
      drawSection(
        '03 // FFT FREKANS SPEKTRUMU (0 Hz – NYQUIST)',
        sumY + sumH + 734,
        290,
        (c, cw, ch) => drawFftSpectrumChart(c, cw, ch, analysis)
      );

      ctx.fillStyle = MUTED_COLOR;
      ctx.font = `500 10px ${MONO_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(
        'VibraVision',
        margin,
        reportH - 28
      );

      const filename = `vibra-rapor-${analysis.dominantFreqHz.toFixed(2)}Hz.png`;
      await exportCanvasAsPng(canvas, filename);
      hapticSuccess();
      setExportState('done');
      setTimeout(() => setExportState('idle'), 1800);
    } catch {
      setExportState('idle');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Chart 1: 2D Vibration Energy Map */}
      <section className="border border-hairline bg-surface">
        <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink">
            Titreşim haritası
          </h3>
          <span className="tabular-mono text-[10px] text-muted">
            RMS
          </span>
        </div>
        <canvas ref={energyCanvasRef} className="block h-[190px] w-full" />
      </section>

      {/* Chart 2: Temporal Vibration Signal */}
      <section className="border border-hairline bg-surface">
        <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink">
            Titreşim sinyali
          </h3>
          <span className="tabular-mono text-[10px] text-muted">
            Normalize genlik
          </span>
        </div>
        <canvas ref={timeCanvasRef} className="block h-[136px] w-full" />
      </section>

      {/* Chart 3: FFT Frequency Spectrum */}
      <section className="border border-hairline bg-surface">
        <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink">
            Frekans spektrumu
          </h3>
          <span className="tabular-mono text-[10px] text-muted">
            0 – {analysis.nyquistHz.toFixed(1)} Hz
          </span>
        </div>
        <canvas ref={fftCanvasRef} className="block h-[152px] w-full" />
      </section>

      {/* Export Engineering Report PNG */}
      <button
        type="button"
        disabled={exportState === 'busy'}
        onClick={() => void handleDownloadReportPng()}
        className="tactile-key flex w-full items-center justify-center gap-2 border border-hairline-strong bg-surface px-4 py-2.5 text-xs font-semibold text-ink hover:border-ink hover:bg-canvas disabled:opacity-60"
      >
        {exportState === 'done' ? (
          <>
            <Check className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
            <span>Rapor hazır</span>
          </>
        ) : native ? (
          <>
            <Share2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
            <span>
              {exportState === 'busy'
                ? 'Rapor Oluşturuluyor...'
                : 'Raporu paylaş (PNG)'}
            </span>
          </>
        ) : (
          <>
            <Download className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
            <span>
              {exportState === 'busy'
                ? 'Rapor Oluşturuluyor...'
                : 'Raporu indir (PNG)'}
            </span>
          </>
        )}
      </button>
    </div>
  );
}
