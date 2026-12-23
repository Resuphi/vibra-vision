import { Pause, Play, SquareDashed } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { BoundingBox, FrameSequence } from '../dsp/types';
import { hapticTick } from '../utils/haptics';

export type PlayerViewMode = 'magnified' | 'original' | 'split';

interface CanvasLoopPlayerProps {
  originalSequence: FrameSequence;
  magnifiedSequence: FrameSequence;
  autoBbox?: BoundingBox;
  dominantFreqHz?: number;
  hasVibration?: boolean;
  /** Optional custom labels (used e.g. for Euler vs Faz side-by-side comparison). */
  leftLabel?: string;
  rightLabel?: string;
  initialMode?: PlayerViewMode;
  defaultShowBox?: boolean;
}

export function CanvasLoopPlayer({
  originalSequence,
  magnifiedSequence,
  autoBbox,
  dominantFreqHz,
  hasVibration = true,
  leftLabel = 'Orijinal',
  rightLabel = 'Büyütülmüş',
  initialMode = 'magnified',
  defaultShowBox = true,
}: CanvasLoopPlayerProps) {
  const [mode, setMode] = useState<PlayerViewMode>(initialMode);
  const [showBox, setShowBox] = useState<boolean>(defaultShowBox);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<0.5 | 1>(1);
  const [splitRatio, setSplitRatio] = useState<number>(0.5);
  const [frameIndex, setFrameIndex] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const magCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const modeRef = useRef(mode);
  const splitRef = useRef(splitRatio);
  const showBoxRef = useRef(showBox);
  const isPlayingRef = useRef(isPlaying);
  const speedRef = useRef(speed);
  const frameIndexRef = useRef(0);
  const draggingRef = useRef(false);

  modeRef.current = mode;
  splitRef.current = splitRatio;
  showBoxRef.current = showBox;
  isPlayingRef.current = isPlaying;
  speedRef.current = speed;

  const width = magnifiedSequence.width || originalSequence.width;
  const height = magnifiedSequence.height || originalSequence.height;
  const fps = Math.max(5, magnifiedSequence.fps || originalSequence.fps || 30);
  const totalFrames = Math.min(
    originalSequence.frames.length,
    magnifiedSequence.frames.length
  );

  // Render a specific frame index onto the visible display canvas
  const drawFrame = (idx: number) => {
    const canvas = canvasRef.current;
    if (!canvas || totalFrames === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const safeIdx = ((idx % totalFrames) + totalFrames) % totalFrames;

    if (!origCanvasRef.current) {
      origCanvasRef.current = document.createElement('canvas');
    }
    if (!magCanvasRef.current) {
      magCanvasRef.current = document.createElement('canvas');
    }
    const origCanvas = origCanvasRef.current;
    const magCanvas = magCanvasRef.current;

    if (origCanvas.width !== width || origCanvas.height !== height) {
      origCanvas.width = width;
      origCanvas.height = height;
    }
    if (magCanvas.width !== width || magCanvas.height !== height) {
      magCanvas.width = width;
      magCanvas.height = height;
    }

    const origCtx = origCanvas.getContext('2d');
    const magCtx = magCanvas.getContext('2d');
    if (!origCtx || !magCtx) return;

    const currentMode = modeRef.current;
    const origBuf = originalSequence.frames[safeIdx];
    const magBuf = magnifiedSequence.frames[safeIdx];

    if (currentMode === 'original' || currentMode === 'split') {
      const imgData = origCtx.createImageData(width, height);
      imgData.data.set(origBuf);
      origCtx.putImageData(imgData, 0, 0);
    }

    if (currentMode === 'magnified' || currentMode === 'split') {
      const imgData = magCtx.createImageData(width, height);
      imgData.data.set(magBuf);
      magCtx.putImageData(imgData, 0, 0);
    }

    ctx.clearRect(0, 0, width, height);

    if (currentMode === 'original') {
      ctx.drawImage(origCanvas, 0, 0, width, height);
    } else if (currentMode === 'magnified') {
      ctx.drawImage(magCanvas, 0, 0, width, height);
    } else {
      const splitX = Math.round(splitRef.current * width);
      if (splitX > 0) {
        ctx.drawImage(origCanvas, 0, 0, splitX, height, 0, 0, splitX, height);
      }
      if (splitX < width) {
        ctx.drawImage(
          magCanvas,
          splitX,
          0,
          width - splitX,
          height,
          splitX,
          0,
          width - splitX,
          height
        );
      }
    }
  };

  // Continuous requestAnimationFrame loop paced accurately to real video FPS * speed
  useEffect(() => {
    if (totalFrames === 0) return;

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let lastUiSync = 0;

    drawFrame(frameIndexRef.current);

    const tick = (now: number) => {
      const dt = Math.min(100, now - lastTime);
      lastTime = now;

      if (isPlayingRef.current) {
        const frameIntervalMs = 1000 / (fps * speedRef.current);
        accumulator += dt;
        if (accumulator >= frameIntervalMs) {
          const steps = Math.floor(accumulator / frameIntervalMs);
          accumulator -= steps * frameIntervalMs;
          frameIndexRef.current = (frameIndexRef.current + steps) % totalFrames;
          drawFrame(frameIndexRef.current);

          if (now - lastUiSync > 90) {
            setFrameIndex(frameIndexRef.current);
            lastUiSync = now;
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [originalSequence, magnifiedSequence, fps, totalFrames, width, height]);

  // Redraw immediately when mode or splitRatio changes while paused
  useEffect(() => {
    drawFrame(frameIndexRef.current);
  }, [mode, splitRatio]);

  const updateSplitFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    setSplitRatio(Math.max(0.05, Math.min(0.95, ratio)));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (mode !== 'split') return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (mode !== 'split' || !draggingRef.current) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const loopPercent = totalFrames > 1 ? (frameIndex / (totalFrames - 1)) * 100 : 0;

  return (
    <div className="border border-hairline bg-surface">
      {/* Top Mode Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-hairline bg-canvas px-2 py-1.5">
        <div className="grid grid-cols-3 border border-hairline bg-surface">
          {(
            [
              { id: 'magnified', label: rightLabel },
              { id: 'original', label: leftLabel },
              { id: 'split', label: 'Bölünmüş' },
            ] as const
          ).map((tab, idx) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (mode !== tab.id) hapticTick();
                setMode(tab.id);
              }}
              className={`tactile-key px-2.5 py-1 text-[11px] font-medium ${
                idx > 0 ? 'border-l border-hairline' : ''
              } ${
                mode === tab.id
                  ? 'bg-ink text-white'
                  : 'bg-surface text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {autoBbox && (
          <button
            type="button"
              aria-label="Hedef kutusu"
              aria-pressed={showBox}
            onClick={() => {
              hapticTick();
              setShowBox((s) => !s);
            }}
            className={`tactile-key flex items-center gap-1 border px-2 py-1 font-mono text-[10px] font-medium uppercase ${
              showBox
                ? 'border-accent bg-accent text-white'
                : 'border-hairline bg-surface text-muted hover:text-ink'
            }`}
          >
            <SquareDashed className="h-3 w-3" strokeWidth={1.75} />
            <span>{showBox ? 'Gizle' : 'Göster'}</span>
          </button>
        )}
      </div>

      {/* Interactive Canvas Viewport */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative w-full overflow-hidden bg-[#141413] select-none ${
          mode === 'split' ? 'cursor-ew-resize touch-none' : ''
        }`}
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          className="block h-full w-full"
        />

        {/* Auto-detected target bounding box with 1.5px #E84C22 corner brackets */}
        {showBox && autoBbox && (
          <div
            className="pointer-events-none absolute"
            style={{
              left: `${autoBbox.x * 100}%`,
              top: `${autoBbox.y * 100}%`,
              width: `${autoBbox.w * 100}%`,
              height: `${autoBbox.h * 100}%`,
            }}
          >
            <span className="absolute top-0 left-0 h-3 w-3 border-t-[1.5px] border-l-[1.5px] border-accent" />
            <span className="absolute top-0 right-0 h-3 w-3 border-t-[1.5px] border-r-[1.5px] border-accent" />
            <span className="absolute bottom-0 left-0 h-3 w-3 border-b-[1.5px] border-l-[1.5px] border-accent" />
            <span className="absolute bottom-0 right-0 h-3 w-3 border-b-[1.5px] border-r-[1.5px] border-accent" />

            {dominantFreqHz !== undefined && (
              <div className="absolute -top-5 left-0 whitespace-nowrap bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                <span className="tabular-mono">
                  {hasVibration
                    ? `${dominantFreqHz.toFixed(2)} Hz`
                    : 'Düşük Sinyal'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Split Draggable Divider Line & Side Labels */}
        {mode === 'split' && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 z-20 w-[1.5px] bg-accent"
              style={{ left: `${splitRatio * 100}%` }}
            >
              <div className="absolute top-1/2 left-1/2 flex h-8 w-5 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-0.5 border border-white bg-accent">
                <span className="h-2.5 w-[1px] bg-white/90" />
              </div>
            </div>

            <span className="pointer-events-none absolute bottom-2.5 left-2 z-10 border border-[#E2E2DC]/30 bg-[#141413]/85 px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#F6F6F3]">
              {leftLabel}
            </span>
            <span className="pointer-events-none absolute right-2 bottom-2.5 z-10 border border-accent bg-[#141413]/85 px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#F6F6F3]">
              {rightLabel}
            </span>
          </>
        )}

        {/* Thin Loop Position Scrubber Hairline */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px] bg-[#141413]/60">
          <div
            className="h-full bg-accent"
            style={{ width: `${loopPercent}%` }}
          />
        </div>
      </div>

      {/* Playback Footer Strip */}
      <div className="flex items-center justify-between gap-2 border-t border-hairline bg-canvas px-3 py-1.5 text-[10px]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              hapticTick();
              setIsPlaying((p) => !p);
            }}
            className="tactile-key flex items-center gap-1.5 font-mono font-semibold uppercase text-ink hover:text-accent"
          >
            {isPlaying ? (
              <>
                <Pause className="h-3 w-3" strokeWidth={2} />
                <span>Duraklat</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3" strokeWidth={2} />
                <span>Oynat</span>
              </>
            )}
          </button>

          {/* Slow-Motion Speed Toggle (0.5x / 1.0x) */}
          <div className="inline-flex border border-hairline bg-surface">
            {([0.5, 1] as const).map((s, idx) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  if (speed !== s) hapticTick();
                  setSpeed(s);
                }}
                className={`tabular-mono px-1.5 py-0.5 text-[9px] font-medium ${
                  idx > 0 ? 'border-l border-hairline' : ''
                } ${
                  speed === s
                    ? 'bg-ink text-white'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {s === 0.5 ? '0.5x' : '1.0x'}
              </button>
            ))}
          </div>
        </div>

        <span className="tabular-mono text-muted">
          {frameIndex + 1}/{totalFrames} · {fps.toFixed(1)} FPS
        </span>
      </div>
    </div>
  );
}
