import {
  AudioLines,
  Timer,
  Aperture,
  Layers3,
  Camera,
  Film,
  Waves,
  SlidersHorizontal,
  X,
  Play,
} from 'lucide-react';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { hapticTick } from '../utils/haptics';
import type { ActiveTab, ScanSettings } from './LiveScannerView';

interface SignalProps {
  value: number;
  choose: (freq: number) => void;
  settings: ScanSettings;
  change: (settings: ScanSettings) => void;
  run: (freq: number) => void;
  open: (source: ActiveTab) => void;
}

const MIN_FREQ_HZ = 1;
const MAX_FREQ_HZ = 28;
const presets = [5, 7, 12.5, 18];
const hz = (v: number) => v.toFixed(1).replace('.', ',');

function clampFreq(v: number): number {
  const clamped = Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, v));
  return Math.round(clamped * 10) / 10;
}

function Brand() {
  return (
    <div className="brand">
      <AudioLines strokeWidth={2.6} size={30} />
      VibraVision
    </div>
  );
}

export function Sources({
  active,
  open,
}: {
  active: ActiveTab;
  open: SignalProps['open'];
}) {
  return (
    <nav className="sources" aria-label="Ölçüm kaynağı">
      {(
        [
          ['camera', Camera, 'Kamera'],
          ['gallery', Film, 'Galeri'],
          ['demo', Waves, 'Test'],
        ] as const
      ).map(([id, Icon, label]) => (
        <button
          key={id}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => open(id)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </nav>
  );
}

function Presets({ value, choose }: SignalProps) {
  return (
    <div className="presets">
      {presets.map((f) => (
        <button
          key={f}
          aria-pressed={Math.abs(value - f) < 0.05}
          onClick={() => {
            hapticTick();
            choose(f);
          }}
        >
          {hz(f)} <small>Hz</small>
        </button>
      ))}
    </div>
  );
}

function Controls({ settings: s, change }: SignalProps) {
  return (
    <div className="controls">
      <div>
        Yöntem
        <div>
          {(['phase', 'euler'] as const).map((m) => (
            <button
              key={m}
              aria-pressed={s.method === m}
              onClick={() => change({ ...s, method: m })}
            >
              {m === 'phase' ? 'Faz' : 'Euler'}
            </button>
          ))}
        </div>
      </div>
      <div>
        Büyütme
        <div>
          {([10, 20, 30] as const).map((a) => (
            <button
              key={a}
              aria-pressed={s.alpha === a}
              onClick={() => change({ ...s, alpha: a })}
            >
              {a}×
            </button>
          ))}
        </div>
      </div>
      <div>
        El sabitleme
        <button
          className="toggle"
          role="switch"
          aria-label="El sabitleme"
          aria-checked={s.stabilize}
          onClick={() => change({ ...s, stabilize: !s.stabilize })}
        >
          <i />
        </button>
      </div>
    </div>
  );
}

function Options(props: SignalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        aria-label="Ölçüm ayarları"
        className="options"
        onClick={() => ref.current?.showModal()}
      >
        <SlidersHorizontal size={20} />
      </button>
      <dialog ref={ref} aria-label="Ölçüm ayarları">
        <header>
          Ölçüm ayarları
          <button aria-label="Kapat" onClick={() => ref.current?.close()}>
            <X />
          </button>
        </header>
        <Controls {...props} />
        <button className="go" onClick={() => ref.current?.close()}>
          Tamam
        </button>
      </dialog>
    </>
  );
}

function Start({ run, value }: SignalProps) {
  return (
    <button className="go" onClick={() => run(value)}>
      <Play size={19} fill="currentColor" />
      Testi başlat
    </button>
  );
}

interface InteractiveWaveProps {
  freq: number;
  onChange: (nextFreq: number) => void;
}

const InteractiveWave = memo(function InteractiveWave({
  freq,
  onChange,
}: InteractiveWaveProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const lastDetentRef = useRef(Math.round(freq));
  const freqRef = useRef(freq);
  const isDraggingStateRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  freqRef.current = freq;
  isDraggingStateRef.current = isDragging;

  // High-DPI 60fps silk-ribbon canvas renderer responding live to freq (0..30 Hz)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let phase = 0;
    let displayFreq = freqRef.current;
    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      // Smooth visual interpolation toward target freq for ultra-silky feel
      const targetFreq = freqRef.current;
      displayFreq += (targetFreq - displayFreq) * (isDraggingStateRef.current ? 0.55 : 0.28);
      if (Math.abs(targetFreq - displayFreq) < 0.005) {
        displayFreq = targetFreq;
      }

      if (!prefersReducedMotion && displayFreq > 0.02) {
        // Gentle phase flow proportional to selected frequency
        phase += dt * (0.65 + displayFreq * 0.12);
      }

      const cssW = canvas.clientWidth || 400;
      const cssH = canvas.clientHeight || 183;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      // 1. Subtle radial ambient lime glow
      const radGrad = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.5,
        8,
        cssW * 0.5,
        cssH * 0.5,
        cssW * 0.48
      );
      radGrad.addColorStop(
        0,
        isDraggingStateRef.current
          ? 'rgba(154, 249, 46, 0.11)'
          : 'rgba(154, 249, 46, 0.065)'
      );
      radGrad.addColorStop(1, 'rgba(154, 249, 46, 0)');
      ctx.fillStyle = radGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // 2. Dot matrix background (#435443, 12px grid)
      ctx.fillStyle = '#435443';
      for (let y = 6; y < cssH; y += 12) {
        for (let x = 6; x < cssW; x += 12) {
          ctx.beginPath();
          ctx.arc(x, y, 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 3. Center horizontal dashed baseline (#75806d)
      const midY = cssH * 0.5;
      ctx.save();
      ctx.strokeStyle = '#75806d';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(cssW, midY);
      ctx.stroke();
      ctx.restore();

      // 4. Multi-strand woven lime-yellow-mint silk ribbon wave
      const limeGrad = ctx.createLinearGradient(0, 0, cssW, 0);
      limeGrad.addColorStop(0, '#9be921');
      limeGrad.addColorStop(0.53, '#edff93');
      limeGrad.addColorStop(1, '#63eb85');

      const strands = 40;
      const samples = 140;
      // Amplitude collapses cleanly to flat at 0.0 Hz and opens up smoothly with Hz
      const ampScale =
        displayFreq <= 0.02
          ? 0
          : Math.min(1, 0.24 + (displayFreq / 3.2) * 0.76);
      const scaleY = cssH / 183;
      const spatialCycles = 1.45 + displayFreq * 0.23;

      ctx.strokeStyle = limeGrad;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      for (let i = strands - 1; i >= 0; i--) {
        const p = i / (strands - 1);
        ctx.globalAlpha = 1 - p * 0.74;
        ctx.lineWidth = i === 0 ? 1.9 : 0.85;

        ctx.beginPath();
        for (let j = 0; j <= samples; j++) {
          const xNorm = j / samples;
          const x = xNorm * cssW;
          const a = xNorm * Math.PI * spatialCycles + p * 2.45 - phase;
          const envelope = (34 + 42 * Math.sin(Math.PI * xNorm)) * ampScale;
          const ribbonTwist = Math.cos(p * 1.25 - 0.16);
          const harmonic = 12 * Math.sin(7 * xNorm + p * 4 - phase * 0.5) * ampScale;
          const y = midY + (Math.sin(a) * envelope * ribbonTwist + harmonic) * scaleY;

          if (j === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 5. Interactive scrubber position hairline + glowing node on baseline
      const ratio = Math.max(
        0,
        Math.min(1, (targetFreq - MIN_FREQ_HZ) / (MAX_FREQ_HZ - MIN_FREQ_HZ))
      );
      const scrubX = 12 + ratio * (cssW - 24);

      ctx.save();
      ctx.strokeStyle = isDraggingStateRef.current
        ? 'rgba(190, 255, 88, 0.65)'
        : 'rgba(190, 255, 88, 0.28)';
      ctx.lineWidth = isDraggingStateRef.current ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(scrubX, 12);
      ctx.lineTo(scrubX, cssH - 22);
      ctx.stroke();

      // Subtle glowing thumb dot on the center dashed line
      ctx.fillStyle = '#101311';
      ctx.beginPath();
      ctx.arc(scrubX, midY, isDraggingStateRef.current ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#beff58';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(scrubX, midY, isDraggingStateRef.current ? 6.5 : 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const updateFreqFromClientX = (clientX: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    const usableW = Math.max(1, rect.width - pad * 2);
    const ratio = (clientX - rect.left - pad) / usableW;
    const next = clampFreq(
      MIN_FREQ_HZ + Math.max(0, Math.min(1, ratio)) * (MAX_FREQ_HZ - MIN_FREQ_HZ)
    );

    const detent = Math.round(next);
    if (detent !== lastDetentRef.current) {
      lastDetentRef.current = detent;
      hapticTick();
    }
    onChange(next);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFreqFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFreqFromClientX(e.clientX);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      hapticTick();
      onChange(clampFreq(freq + 0.5));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      hapticTick();
      onChange(clampFreq(freq - 0.5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      hapticTick();
      onChange(MIN_FREQ_HZ);
    } else if (e.key === 'End') {
      e.preventDefault();
      hapticTick();
      onChange(MAX_FREQ_HZ);
    }
  };

  return (
    <div
      ref={wrapRef}
      role="slider"
      tabIndex={0}
      aria-label="Hedef test frekansı (1–28 Hz, Nyquist 30 Hz)"
      aria-valuemin={MIN_FREQ_HZ}
      aria-valuemax={MAX_FREQ_HZ}
      aria-valuenow={freq}
      aria-valuetext={`${hz(freq)} Hertz`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className={`ribbon ribbon-interactive${isDragging ? ' is-dragging' : ''}`}
    >
      <canvas ref={canvasRef} className="ribbon-canvas" />
      <div className="ribbon-scale" aria-hidden="true">
        <span>1 Hz</span>
        <span className="ribbon-hint">
          {isDragging ? `${hz(freq)} Hz` : '← Kaydır →'}
        </span>
        <span>28 Hz (Nyq 30)</span>
      </div>
    </div>
  );
});

export function Sinyal(p: SignalProps) {
  return (
    <article>
      <header>
        <Brand />
        <Options {...p} />
      </header>
      <Sources active="demo" open={p.open} />
      <section className="signal">
        <div className="target">Hedef frekans</div>
        <h2>
          {hz(p.value)} <span>Hz</span>
        </h2>
        <strong>{Math.round(p.value * 60)} RPM</strong>
        <InteractiveWave freq={p.value} onChange={p.choose} />
      </section>
      <Presets {...p} />
      <div className="specs">
        <span>
          <Timer />3 sn
        </span>
        <span>
          <Aperture />
          60 FPS
        </span>
        <span>
          <Layers3 />
          {p.settings.method === 'phase' ? 'Faz' : 'Euler'} · {p.settings.alpha}
          ×
        </span>
      </div>
      <Start {...p} />
    </article>
  );
}
