import { VISIBILITY_DEFAULTS, type VisibilityParams } from './constants';
import type { RgbaFrame, VisibilityFeatures } from './types';

export function extractVisibilityFeatures(
  frame: RgbaFrame,
  params: VisibilityParams = VISIBILITY_DEFAULTS
): VisibilityFeatures {
  const { data, width, height } = frame;
  if (width < 3 || height < 3 || data.length < width * height * 4) {
    throw new Error('Invalid frame buffer for visibility feature extraction');
  }

  const y0 = Math.max(0, Math.floor(height * params.roiTop));
  const y1 = Math.min(height, Math.ceil(height * params.roiBottom));
  const roiH = Math.max(1, y1 - y0);
  const count = roiH * width;
  const upperCutoffY = height * 0.5;

  const luma = new Float32Array(count);
  const minRgb = new Float32Array(count);

  let sumY = 0;
  let sumY2 = 0;
  let sumSat = 0;
  let upperSum = 0;
  let upperCount = 0;

  // Pass 1: luminance, saturation, dark-channel base (min of RGB), and running sums
  for (let ry = 0; ry < roiH; ry++) {
    const y = y0 + ry;
    const isUpper = y < upperCutoffY;
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = ry * width + x;

      const r = data[srcIdx] / 255;
      const g = data[srcIdx + 1] / 255;
      const b = data[srcIdx + 2] / 255;

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);

      luma[dstIdx] = lum;
      minRgb[dstIdx] = minC;

      sumY += lum;
      sumY2 += lum * lum;
      sumSat += maxC > 1e-4 ? (maxC - minC) / maxC : 0;

      if (isUpper) {
        upperSum += lum;
        upperCount += 1;
      }
    }
  }

  const meanLuma = sumY / count;
  const variance = Math.max(0, sumY2 / count - meanLuma * meanLuma);
  const lumaStd = Math.sqrt(variance);
  const meanSaturation = sumSat / count;
  const upperHalfBrightness = upperCount > 0 ? upperSum / upperCount : meanLuma;

  // Pass 2a: 3x3 Sobel edge density inside the ROI
  let edgeDensity = 0;
  if (roiH >= 3 && width >= 3) {
    const edgeThreshSq = params.edgeThreshold * params.edgeThreshold;
    let edgeCount = 0;
    let interiorPixels = 0;

    for (let ry = 1; ry < roiH - 1; ry++) {
      const rowPrev = (ry - 1) * width;
      const row = ry * width;
      const rowNext = (ry + 1) * width;

      for (let x = 1; x < width - 1; x++) {
        const tl = luma[rowPrev + x - 1];
        const t = luma[rowPrev + x];
        const tr = luma[rowPrev + x + 1];
        const l = luma[row + x - 1];
        const r = luma[row + x + 1];
        const bl = luma[rowNext + x - 1];
        const b = luma[rowNext + x];
        const br = luma[rowNext + x + 1];

        const gx = -tl + tr - 2 * l + 2 * r - bl + br;
        const gy = -tl - 2 * t - tr + bl + 2 * b + br;

        if (gx * gx + gy * gy > edgeThreshSq) {
          edgeCount += 1;
        }
        interiorPixels += 1;
      }
    }
    edgeDensity = interiorPixels > 0 ? edgeCount / interiorPixels : 0;
  }

  // Pass 2b: non-overlapping patch dark channel + 95th percentile
  const patchSize = Math.max(1, params.darkPatchSize);
  const patchMins: number[] = [];
  let darkSum = 0;

  for (let by = 0; by < roiH; by += patchSize) {
    const byEnd = Math.min(by + patchSize, roiH);
    for (let bx = 0; bx < width; bx += patchSize) {
      const bxEnd = Math.min(bx + patchSize, width);
      let blockMin = 1;

      for (let ry = by; ry < byEnd; ry++) {
        const row = ry * width;
        for (let x = bx; x < bxEnd; x++) {
          const v = minRgb[row + x];
          if (v < blockMin) blockMin = v;
        }
      }
      patchMins.push(blockMin);
      darkSum += blockMin;
    }
  }

  const darkChannelMean = patchMins.length > 0 ? darkSum / patchMins.length : 0;
  patchMins.sort((a, b) => a - b);
  const p95Idx = Math.floor(0.95 * (patchMins.length - 1));
  const darkChannelP95 = patchMins.length > 0 ? patchMins[p95Idx] : 0;

  return {
    meanLuma,
    lumaStd,
    edgeDensity,
    darkChannelMean,
    darkChannelP95,
    upperHalfBrightness,
    meanSaturation,
  };
}