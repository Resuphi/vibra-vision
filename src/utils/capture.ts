import type { FrameSequence } from '../dsp/types';

export interface LiveCaptureOptions {
  /** Capture duration in seconds (default: 3.0). */
  durationSec?: number;
  /** Maximum frame width in pixels; output dimensions are always multiples of 8 (default: 240). */
  maxWidth?: number;
  /** Safety ceiling on captured frame count (default: 360). */
  maxFrames?: number;
  /** Optional AbortSignal to stop capture early. */
  signal?: AbortSignal;
  /** Progress callback receiving [0..1] ratio, frame count, and current FPS estimate. */
  onProgress?: (progress01: number, frameCount: number, liveFps: number) => void;
}

export interface VideoFileCaptureOptions {
  /** Maximum duration in seconds to extract from the start of the video (default: 4.0). */
  maxDurationSec?: number;
  /** Maximum number of frames to extract (default: 240). */
  maxFrames?: number;
  /** Maximum frame width in pixels; output dimensions are always multiples of 8 (default: 240). */
  maxWidth?: number;
  /** Optional AbortSignal to cancel extraction. */
  signal?: AbortSignal;
  /** Progress callback receiving [0..1] ratio and extracted frame count. */
  onProgress?: (progress01: number, frameCount: number) => void;
}

/**
 * Compute aspect-ratio-preserving dimensions capped at `maxWidth` with both
 * width and height guaranteed to be multiples of 8 (minimum 16x16).
 */
export function computeAlignedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number = 240
): { width: number; height: number } {
  const safeSrcW = Math.max(16, srcWidth || 640);
  const safeSrcH = Math.max(16, srcHeight || 480);
  const scale = Math.min(1, maxWidth / safeSrcW);

  let width = Math.floor((safeSrcW * scale) / 8) * 8;
  width = Math.max(16, Math.min(maxWidth - (maxWidth % 8), width));

  let height = Math.round((safeSrcH * (width / safeSrcW)) / 8) * 8;
  height = Math.max(16, height);

  return { width, height };
}

/**
 * Compute accurate average FPS from monotonic frame timestamps (in milliseconds).
 */
export function computeAverageFps(
  timestampsMs: number[],
  fallbackFps: number = 30
): number {
  const n = timestampsMs.length;
  if (n < 2) return fallbackFps;

  const totalSpanMs = timestampsMs[n - 1] - timestampsMs[0];
  if (totalSpanMs <= 1) return fallbackFps;

  const fps = ((n - 1) * 1000) / totalSpanMs;
  if (!Number.isFinite(fps) || fps < 5 || fps > 240) {
    return fallbackFps;
  }
  return fps;
}

function createAbortError(): Error {
  const err = new Error('Kare yakalama iptal edildi.');
  err.name = 'AbortError';
  return err;
}

/**
 * Capture frames from a live `<video>` stream into 8-aligned `Uint8ClampedArray`
 * buffers (max width 240px) using `requestVideoFrameCallback` with a
 * `requestAnimationFrame` fallback. Calculates true average FPS from frame timestamps.
 */
export function captureLiveFrames(
  video: HTMLVideoElement,
  options?: LiveCaptureOptions
): Promise<FrameSequence> {
  const durationSec = options?.durationSec ?? 3.0;
  const maxWidth = options?.maxWidth ?? 240;
  const maxFrames = options?.maxFrames ?? 360;
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  return new Promise<FrameSequence>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      reject(new Error('Kamera görüntüsü henüz hazır değil.'));
      return;
    }

    const { width, height } = computeAlignedDimensions(
      video.videoWidth,
      video.videoHeight,
      maxWidth
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      reject(new Error('Canvas 2D bağlamı oluşturulamadı.'));
      return;
    }

    const useRVFC = typeof video.requestVideoFrameCallback === 'function';

    const frames: Uint8ClampedArray[] = [];
    const timestampsMs: number[] = [];
    const durationMs = durationSec * 1000;

    let startWallMs: number | null = null;
    let lastMediaTime = -1;
    let pendingHandle: number | null = null;
    let finished = false;

    const cleanup = () => {
      if (pendingHandle !== null) {
        if (useRVFC && typeof video.cancelVideoFrameCallback === 'function') {
          video.cancelVideoFrameCallback(pendingHandle);
        } else {
          cancelAnimationFrame(pendingHandle);
        }
        pendingHandle = null;
      }
      signal?.removeEventListener('abort', handleAbort);
    };

    const finishSuccess = () => {
      if (finished) return;
      finished = true;
      cleanup();
      if (frames.length < 8) {
        reject(new Error('Yeterli video karesi yakalanamadı (en az 8 kare gerekli).'));
        return;
      }
      const fps = computeAverageFps(timestampsMs, 30);
      resolve({
        width,
        height,
        fps,
        frames,
      });
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(createAbortError());
    };

    signal?.addEventListener('abort', handleAbort, { once: true });

    const sampleFrame = (wallNow: number, mediaTimeSec?: number) => {
      if (finished) return;

      if (startWallMs === null) {
        startWallMs = wallNow;
      }

      const isDuplicate =
        mediaTimeSec !== undefined &&
        lastMediaTime >= 0 &&
        Math.abs(mediaTimeSec - lastMediaTime) < 1e-4;

      if (!isDuplicate) {
        if (mediaTimeSec !== undefined) {
          lastMediaTime = mediaTimeSec;
        }
        ctx.drawImage(video, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        frames.push(new Uint8ClampedArray(imageData.data));

        const ts =
          mediaTimeSec !== undefined && mediaTimeSec > 0
            ? mediaTimeSec * 1000
            : wallNow;
        if (timestampsMs.length === 0 || ts > timestampsMs[timestampsMs.length - 1]) {
          timestampsMs.push(ts);
        } else {
          timestampsMs.push(wallNow);
        }
      }

      const elapsedMs = wallNow - startWallMs;
      const progress01 = Math.min(1, elapsedMs / durationMs);
      const liveFps = computeAverageFps(timestampsMs, 30);
      onProgress?.(progress01, frames.length, liveFps);

      if (elapsedMs >= durationMs || frames.length >= maxFrames) {
        finishSuccess();
        return;
      }

      scheduleNext();
    };

    const scheduleNext = () => {
      if (finished) return;
      if (useRVFC) {
        pendingHandle = video.requestVideoFrameCallback((now, meta) => {
          pendingHandle = null;
          sampleFrame(now, meta.mediaTime);
        });
      } else {
        pendingHandle = requestAnimationFrame((now) => {
          pendingHandle = null;
          sampleFrame(now);
        });
      }
    };

    scheduleNext();
  });
}

function waitForEvent(
  target: EventTarget,
  eventName: string,
  errorEventName = 'error'
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Video dosyası okunamadı veya desteklenmeyen biçimde.'));
    };
    const cleanup = () => {
      target.removeEventListener(eventName, onOk);
      target.removeEventListener(errorEventName, onErr);
    };
    target.addEventListener(eventName, onOk, { once: true });
    target.addEventListener(errorEventName, onErr, { once: true });
  });
}

/**
 * Fallback frame extraction via sequential seeking when `requestVideoFrameCallback`
 * or programmatic playback is unavailable.
 */
async function extractViaSeeking(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  targetDurationSec: number,
  maxFrames: number,
  signal?: AbortSignal,
  onProgress?: (progress01: number, frameCount: number) => void
): Promise<FrameSequence> {
  const stepFps = 30;
  const stepSec = 1 / stepFps;
  const totalSteps = Math.min(
    maxFrames,
    Math.max(8, Math.floor(targetDurationSec * stepFps))
  );

  const frames: Uint8ClampedArray[] = [];
  const timestampsMs: number[] = [];

  for (let i = 0; i < totalSteps; i++) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    const targetTime = Math.min(targetDurationSec, i * stepSec);
    const seekPromise = waitForEvent(video, 'seeked');
    video.currentTime = targetTime;
    await seekPromise;

    ctx.drawImage(video, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    frames.push(new Uint8ClampedArray(img.data));
    timestampsMs.push(video.currentTime * 1000);

    onProgress?.(Math.min(1, (i + 1) / totalSteps), frames.length);
  }

  return {
    width,
    height,
    fps: computeAverageFps(timestampsMs, stepFps),
    frames,
  };
}

/**
 * Extract up to the first `maxDurationSec` (default 4.0s) or `maxFrames` (default 240)
 * frames from a gallery video file (MP4/MOV/WebM) with 60 FPS support, aligned to
 * multiples of 8 (max width 240px), computing real FPS from decoded frame timestamps.
 */
export async function extractVideoFileFrames(
  file: File,
  options?: VideoFileCaptureOptions
): Promise<FrameSequence> {
  const maxDurationSec = options?.maxDurationSec ?? 4.0;
  const maxFrames = options?.maxFrames ?? 240;
  const maxWidth = options?.maxWidth ?? 240;
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  if (signal?.aborted) {
    throw createAbortError();
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    const metadataLoaded = waitForEvent(video, 'loadeddata');
    video.load();
    await metadataLoaded;

    if (signal?.aborted) {
      throw createAbortError();
    }

    const duration =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : maxDurationSec;
    const targetDurationSec = Math.min(duration, maxDurationSec);

    const { width, height } = computeAlignedDimensions(
      video.videoWidth,
      video.videoHeight,
      maxWidth
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D bağlamı oluşturulamadı.');
    }

    const useRVFC = typeof video.requestVideoFrameCallback === 'function';

    if (useRVFC) {
      try {
        const result = await new Promise<FrameSequence>((resolve, reject) => {
          const frames: Uint8ClampedArray[] = [];
          const timestampsMs: number[] = [];
          let lastMediaTime = -1;
          let pendingHandle: number | null = null;
          let finished = false;

          const cleanup = () => {
            video.pause();
            if (
              pendingHandle !== null &&
              typeof video.cancelVideoFrameCallback === 'function'
            ) {
              video.cancelVideoFrameCallback(pendingHandle);
              pendingHandle = null;
            }
            video.removeEventListener('ended', onEnded);
            video.removeEventListener('error', onError);
            signal?.removeEventListener('abort', onAbort);
          };

          const finish = () => {
            if (finished) return;
            finished = true;
            cleanup();
            if (frames.length < 8) {
              reject(new Error('Videodan yeterli kare okunamadı.'));
              return;
            }
            const fps = computeAverageFps(timestampsMs, 30);
            resolve({ width, height, fps, frames });
          };

          const onEnded = () => finish();
          const onError = () => {
            if (finished) return;
            finished = true;
            cleanup();
            reject(new Error('Video oynatma sırasında okuma hatası oluştu.'));
          };
          const onAbort = () => {
            if (finished) return;
            finished = true;
            cleanup();
            reject(createAbortError());
          };

          video.addEventListener('ended', onEnded, { once: true });
          video.addEventListener('error', onError, { once: true });
          signal?.addEventListener('abort', onAbort, { once: true });

          const onFrame: VideoFrameRequestCallback = (_now, meta) => {
            if (finished) return;

            const isDuplicate =
              lastMediaTime >= 0 && Math.abs(meta.mediaTime - lastMediaTime) < 1e-4;

            if (!isDuplicate) {
              lastMediaTime = meta.mediaTime;
              ctx.drawImage(video, 0, 0, width, height);
              const img = ctx.getImageData(0, 0, width, height);
              frames.push(new Uint8ClampedArray(img.data));
              timestampsMs.push(meta.mediaTime * 1000);
            }

            const timeProgress =
              targetDurationSec > 0 ? meta.mediaTime / targetDurationSec : 0;
            const frameProgress = frames.length / maxFrames;
            onProgress?.(Math.min(1, Math.max(timeProgress, frameProgress)), frames.length);

            if (
              meta.mediaTime >= targetDurationSec ||
              frames.length >= maxFrames ||
              video.ended
            ) {
              finish();
              return;
            }

            pendingHandle = video.requestVideoFrameCallback(onFrame);
          };

          video.currentTime = 0;
          pendingHandle = video.requestVideoFrameCallback(onFrame);
          video.play().catch((err) => {
            if (finished) return;
            finished = true;
            cleanup();
            reject(err);
          });
        });

        return result;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw err;
        }
        // Fallback to deterministic seeking if play() was blocked
      }
    }

    return await extractViaSeeking(
      video,
      ctx,
      width,
      height,
      targetDurationSec,
      maxFrames,
      signal,
      onProgress
    );
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
