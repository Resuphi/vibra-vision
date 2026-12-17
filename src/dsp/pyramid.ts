export interface PyramidLevel {
  data: Float32Array;
  width: number;
  height: number;
}

export interface LaplacianPyramid {
  /** High-to-medium frequency bandpass levels (0 = finest). */
  bands: PyramidLevel[];
  /** Coarsest lowpass residual level. */
  residual: PyramidLevel;
  /** Aligned width (multiple of 8) used for pyramid construction. */
  width: number;
  /** Aligned height (multiple of 8) used for pyramid construction. */
  height: number;
  /** Original input width prior to alignment cropping. */
  originalWidth: number;
  /** Original input height prior to alignment cropping. */
  originalHeight: number;
}

export interface AlignedDimensions {
  width: number;
  height: number;
  wasCropped: boolean;
}

/**
 * Clamp/reflect index into [0, length - 1] using symmetric border reflection.
 */
function reflectIndex(i: number, length: number): number {
  if (length <= 1) return 0;
  let idx = i;
  while (idx < 0 || idx >= length) {
    if (idx < 0) idx = -idx;
    if (idx >= length) idx = 2 * length - 2 - idx;
  }
  return idx;
}

/**
 * Align dimensions down to the nearest multiple of 8 (minimum 8) for safe
 * 3- or 4-level dyadic Laplacian pyramid decomposition.
 */
export function alignDimensionsToMultipleOf8(
  width: number,
  height: number
): AlignedDimensions {
  const alignedW = Math.max(8, width - (width % 8));
  const alignedH = Math.max(8, height - (height % 8));
  return {
    width: alignedW,
    height: alignedH,
    wasCropped: alignedW !== width || alignedH !== height,
  };
}

/**
 * Safely crop a Float32Array plane to multiple-of-8 dimensions if needed.
 * Returns the original buffer directly when already aligned.
 */
export function cropPlaneToMultipleOf8(
  src: Float32Array,
  width: number,
  height: number
): PyramidLevel {
  const aligned = alignDimensionsToMultipleOf8(width, height);
  if (!aligned.wasCropped) {
    return { data: src, width, height };
  }

  const outW = aligned.width;
  const outH = aligned.height;
  const dst = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const srcOffset = y * width;
    const dstOffset = y * outW;
    for (let x = 0; x < outW; x++) {
      dst[dstOffset + x] = src[srcOffset + x];
    }
  }
  return { data: dst, width: outW, height: outH };
}

/**
 * Downsample a 2D Float32Array plane by 2x using separable 5-tap binomial
 * filtering ([1, 4, 6, 4, 1] / 16).
 */
export function pyrDown(
  src: Float32Array,
  width: number,
  height: number
): PyramidLevel {
  const outW = Math.max(1, Math.ceil(width / 2));
  const outH = Math.max(1, Math.ceil(height / 2));

  // Separable 1D horizontal blur + 2x decimation -> (outW x height)
  const temp = new Float32Array(outW * height);
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const tmpRow = y * outW;
    for (let x = 0; x < outW; x++) {
      const cx = x * 2;
      const xM2 = reflectIndex(cx - 2, width);
      const xM1 = reflectIndex(cx - 1, width);
      const x0 = reflectIndex(cx, width);
      const xP1 = reflectIndex(cx + 1, width);
      const xP2 = reflectIndex(cx + 2, width);

      temp[tmpRow + x] =
        (src[srcRow + xM2] +
          4 * src[srcRow + xM1] +
          6 * src[srcRow + x0] +
          4 * src[srcRow + xP1] +
          src[srcRow + xP2]) *
        0.0625;
    }
  }

  // Separable 1D vertical blur + 2x decimation -> (outW x outH)
  const dst = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const cy = y * 2;
    const yM2 = reflectIndex(cy - 2, height) * outW;
    const yM1 = reflectIndex(cy - 1, height) * outW;
    const y0 = reflectIndex(cy, height) * outW;
    const yP1 = reflectIndex(cy + 1, height) * outW;
    const yP2 = reflectIndex(cy + 2, height) * outW;
    const dstRow = y * outW;

    for (let x = 0; x < outW; x++) {
      dst[dstRow + x] =
        (temp[yM2 + x] +
          4 * temp[yM1 + x] +
          6 * temp[y0 + x] +
          4 * temp[yP1 + x] +
          temp[yP2 + x]) *
        0.0625;
    }
  }

  return { data: dst, width: outW, height: outH };
}

/**
 * Upsample a 2D Float32Array plane by 2x using separable 5-tap binomial
 * interpolation (2 * [1, 4, 6, 4, 1] / 16 applied to zero-inserted samples).
 */
export function pyrUp(
  src: Float32Array,
  width: number,
  height: number,
  targetWidth: number = width * 2,
  targetHeight: number = height * 2
): Float32Array {
  // Separable 1D horizontal upsample -> (targetWidth x height)
  // Even positions 2i: (1*s[i-1] + 6*s[i] + 1*s[i+1]) / 8
  // Odd  positions 2i+1: (4*s[i] + 4*s[i+1]) / 8
  const temp = new Float32Array(targetWidth * height);
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const tmpRow = y * targetWidth;
    for (let x = 0; x < targetWidth; x++) {
      const i = x >> 1;
      if ((x & 1) === 0) {
        const iM = reflectIndex(i - 1, width);
        const i0 = reflectIndex(i, width);
        const iP = reflectIndex(i + 1, width);
        temp[tmpRow + x] =
          0.125 * src[srcRow + iM] +
          0.75 * src[srcRow + i0] +
          0.125 * src[srcRow + iP];
      } else {
        const i0 = reflectIndex(i, width);
        const iP = reflectIndex(i + 1, width);
        temp[tmpRow + x] = 0.5 * (src[srcRow + i0] + src[srcRow + iP]);
      }
    }
  }

  // Separable 1D vertical upsample -> (targetWidth x targetHeight)
  const dst = new Float32Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y++) {
    const j = y >> 1;
    const dstRow = y * targetWidth;
    if ((y & 1) === 0) {
      const rM = reflectIndex(j - 1, height) * targetWidth;
      const r0 = reflectIndex(j, height) * targetWidth;
      const rP = reflectIndex(j + 1, height) * targetWidth;
      for (let x = 0; x < targetWidth; x++) {
        dst[dstRow + x] =
          0.125 * temp[rM + x] + 0.75 * temp[r0 + x] + 0.125 * temp[rP + x];
      }
    } else {
      const r0 = reflectIndex(j, height) * targetWidth;
      const rP = reflectIndex(j + 1, height) * targetWidth;
      for (let x = 0; x < targetWidth; x++) {
        dst[dstRow + x] = 0.5 * (temp[r0 + x] + temp[rP + x]);
      }
    }
  }

  return dst;
}

/**
 * Build a multi-scale Laplacian pyramid (3 or 4 total levels; default 4).
 * Automatically crops/aligns inputs whose dimensions are not multiples of 8.
 */
export function buildLaplacianPyramid(
  src: Float32Array,
  width: number,
  height: number,
  levels: 3 | 4 = 4
): LaplacianPyramid {
  if (width < 8 || height < 8) {
    throw new Error(`Pyramid requires at least 8x8 frames, got ${width}x${height}`);
  }

  const aligned = cropPlaneToMultipleOf8(src, width, height);
  const numBandpassLevels = levels - 1;
  const bands: PyramidLevel[] = new Array(numBandpassLevels);

  let current: PyramidLevel = aligned;

  for (let l = 0; l < numBandpassLevels; l++) {
    const down = pyrDown(current.data, current.width, current.height);
    const up = pyrUp(down.data, down.width, down.height, current.width, current.height);

    const n = current.width * current.height;
    const band = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      band[i] = current.data[i] - up[i];
    }

    bands[l] = {
      data: band,
      width: current.width,
      height: current.height,
    };
    current = down;
  }

  return {
    bands,
    residual: current,
    width: aligned.width,
    height: aligned.height,
    originalWidth: width,
    originalHeight: height,
  };
}

/**
 * Collapse a Laplacian pyramid back into a reconstructed 2D Float32Array plane.
 */
export function collapseLaplacianPyramid(pyramid: LaplacianPyramid): PyramidLevel {
  let curData: Float32Array = new Float32Array(pyramid.residual.data);
  let curW = pyramid.residual.width;
  let curH = pyramid.residual.height;

  for (let l = pyramid.bands.length - 1; l >= 0; l--) {
    const band = pyramid.bands[l];
    const up = pyrUp(curData, curW, curH, band.width, band.height);
    const n = band.width * band.height;
    for (let i = 0; i < n; i++) {
      up[i] += band.data[i];
    }
    curData = up;
    curW = band.width;
    curH = band.height;
  }

  return {
    data: curData,
    width: curW,
    height: curH,
  };
}
