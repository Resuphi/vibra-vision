export interface StabilizeOptions {
  /** Maximum integer pixel shift to search in each direction (default: 12). */
  maxShiftPx?: number;
  /** Minimum shift magnitude in pixels required to apply bilinear warp (default: 0.08). */
  thresholdPx?: number;
}

/**
 * Compute 1D column-mean (horizontal) and row-mean (vertical) projections of a luminance frame.
 */
function computeProjections(
  frame: Float32Array,
  width: number,
  height: number,
  colProj: Float32Array,
  rowProj: Float32Array
): void {
  colProj.fill(0);
  rowProj.fill(0);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      const v = frame[rowOffset + x];
      rowSum += v;
      colProj[x] += v;
    }
    rowProj[y] = rowSum / width;
  }

  const invH = 1 / height;
  for (let x = 0; x < width; x++) {
    colProj[x] *= invH;
  }

  // Subtract DC mean from both projections
  let colMean = 0;
  for (let x = 0; x < width; x++) colMean += colProj[x];
  colMean /= width;
  for (let x = 0; x < width; x++) colProj[x] -= colMean;

  let rowMean = 0;
  for (let y = 0; y < height; y++) rowMean += rowProj[y];
  rowMean /= height;
  for (let y = 0; y < height; y++) rowProj[y] -= rowMean;
}

/**
 * Estimate sub-pixel 1D shift of `cur` relative to `ref` via normalized
 * cross-correlation and parabolic peak interpolation.
 * Positive return value means `cur` shifted in the +index direction relative to `ref`.
 */
function estimateShift1D(
  ref: Float32Array,
  cur: Float32Array,
  maxShift: number
): number {
  const n = ref.length;
  const maxLag = Math.min(maxShift, Math.floor(n / 4));
  const numLags = 2 * maxLag + 1;
  const corr = new Float32Array(numLags);

  let bestIdx = maxLag;
  let bestScore = -Infinity;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const start = Math.max(0, -lag);
    const end = Math.min(n, n - lag);
    let dot = 0;
    let normRef = 0;
    let normCur = 0;

    for (let i = start; i < end; i++) {
      const r = ref[i];
      const c = cur[i + lag];
      dot += r * c;
      normRef += r * r;
      normCur += c * c;
    }

    const denom = Math.sqrt(normRef * normCur);
    const score = denom > 1e-12 ? dot / denom : 0;
    const idx = lag + maxLag;
    corr[idx] = score;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  let delta = 0;
  if (bestIdx > 0 && bestIdx < numLags - 1) {
    const alpha = corr[bestIdx - 1];
    const beta = corr[bestIdx];
    const gamma = corr[bestIdx + 1];
    const pDenom = alpha - 2 * beta + gamma;
    if (Math.abs(pDenom) > 1e-12) {
      delta = (0.5 * (alpha - gamma)) / pDenom;
      if (delta > 0.5) delta = 0.5;
      if (delta < -0.5) delta = -0.5;
    }
  }

  return bestIdx - maxLag + delta;
}

/**
 * Warp a luminance frame by (-dx, -dy) using bilinear interpolation
 * (sampling source at (x + dx, y + dy)) with clamped border coordinates.
 */
function shiftFrameBilinear(
  src: Float32Array,
  width: number,
  height: number,
  dx: number,
  dy: number
): Float32Array {
  const dst = new Float32Array(width * height);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(maxY, y + dy));
    const y0 = Math.floor(sy);
    const y1 = Math.min(maxY, y0 + 1);
    const fy = sy - y0;
    const wy0 = 1 - fy;

    const row0 = y0 * width;
    const row1 = y1 * width;
    const dstRow = y * width;

    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(maxX, x + dx));
      const x0 = Math.floor(sx);
      const x1 = Math.min(maxX, x0 + 1);
      const fx = sx - x0;
      const wx0 = 1 - fx;

      const v00 = src[row0 + x0];
      const v10 = src[row0 + x1];
      const v01 = src[row1 + x0];
      const v11 = src[row1 + x1];

      dst[dstRow + x] =
        (v00 * wx0 + v10 * fx) * wy0 + (v01 * wx0 + v11 * fx) * fy;
    }
  }

  return dst;
}

/**
 * Optional hand/camera shake compensation for a sequence of luminance frames.
 * Computes 1D horizontal/vertical projections, estimates sub-pixel global (dx, dy)
 * relative to frame 0 via cross-correlation + parabolic interpolation, and
 * inversely aligns frames whose global shift exceeds thresholdPx (default 0.08 px).
 */
export function stabilizeFrames(
  frames: Float32Array[],
  width: number,
  height: number,
  options?: StabilizeOptions
): Float32Array[] {
  if (frames.length <= 1) {
    return frames;
  }

  const maxShiftPx = options?.maxShiftPx ?? 12;
  const thresholdPx = options?.thresholdPx ?? 0.08;

  const refCol = new Float32Array(width);
  const refRow = new Float32Array(height);
  computeProjections(frames[0], width, height, refCol, refRow);

  const curCol = new Float32Array(width);
  const curRow = new Float32Array(height);

  const stabilized: Float32Array[] = new Array(frames.length);
  stabilized[0] = frames[0];

  for (let t = 1; t < frames.length; t++) {
    computeProjections(frames[t], width, height, curCol, curRow);
    const dx = estimateShift1D(refCol, curCol, maxShiftPx);
    const dy = estimateShift1D(refRow, curRow, maxShiftPx);

    if (Math.hypot(dx, dy) > thresholdPx) {
      stabilized[t] = shiftFrameBilinear(frames[t], width, height, dx, dy);
    } else {
      stabilized[t] = frames[t];
    }
  }

  return stabilized;
}
