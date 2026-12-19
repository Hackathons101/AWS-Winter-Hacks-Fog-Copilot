import type { VisBand } from '@fog/contracts';
import { VISIBILITY_DEFAULTS, type VisibilityParams } from './constants';
import type { RawVisibilityEstimate, VisibilityFeatures } from './types';

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function scoreHigherIsFoggier(value: number, clearVal: number, fogVal: number): number {
  const denom = fogVal - clearVal;
  if (Math.abs(denom) < 1e-6) return 0;
  return clamp01((value - clearVal) / denom);
}

function scoreLowerIsFoggier(value: number, clearVal: number, fogVal: number): number {
  const denom = clearVal - fogVal;
  if (Math.abs(denom) < 1e-6) return 0;
  return clamp01((clearVal - value) / denom);
}

export function classifyVisibility(
  features: VisibilityFeatures,
  params: VisibilityParams = VISIBILITY_DEFAULTS
): RawVisibilityEstimate {
  const { safety, featureRanges, weights, thresholds } = params;

  // 1. Safety guard runs first (prevents dark/night frames from looking "clear")
  if (
    features.meanLuma < safety.minMeanLuma ||
    features.meanLuma > safety.maxMeanLuma ||
    features.edgeDensity < safety.minEdgeDensity
  ) {
    return { band: 'unknown', confidence: 0, fogScore: 1, isUnsafe: true };
  }

  // 2. Map each feature to [0..1] where 0 = clear, 1 = dense fog
  const sLumaStd = scoreLowerIsFoggier(
    features.lumaStd,
    featureRanges.lumaStd.clear,
    featureRanges.lumaStd.fog
  );
  const sEdges = scoreLowerIsFoggier(
    features.edgeDensity,
    featureRanges.edgeDensity.clear,
    featureRanges.edgeDensity.fog
  );
  const sSat = scoreLowerIsFoggier(
    features.meanSaturation,
    featureRanges.meanSaturation.clear,
    featureRanges.meanSaturation.fog
  );
  const sDarkMean = scoreHigherIsFoggier(
    features.darkChannelMean,
    featureRanges.darkChannelMean.clear,
    featureRanges.darkChannelMean.fog
  );
  const sDarkP95 = scoreHigherIsFoggier(
    features.darkChannelP95,
    featureRanges.darkChannelP95.clear,
    featureRanges.darkChannelP95.fog
  );
  const sUpper = scoreHigherIsFoggier(
    features.upperHalfBrightness,
    featureRanges.upperHalfBrightness.clear,
    featureRanges.upperHalfBrightness.fog
  );

  // 3. Weighted fog score
  const fogScore = clamp01(
    weights.lumaStd * sLumaStd +
      weights.edgeDensity * sEdges +
      weights.meanSaturation * sSat +
      weights.darkChannelMean * sDarkMean +
      weights.darkChannelP95 * sDarkP95 +
      weights.upperHalfBrightness * sUpper
  );

  // 4. Band + margin-based confidence
  let band: VisBand;
  let confidence: number;
  if (fogScore >= thresholds.low) {
    band = 'low';
    confidence = clamp01((fogScore - thresholds.low) / 0.25);
  } else if (fogScore >= thresholds.medium) {
    band = 'medium';
    const halfSpan = Math.max(0.05, (thresholds.low - thresholds.medium) / 2);
    const distToEdge = Math.min(fogScore - thresholds.medium, thresholds.low - fogScore);
    confidence = clamp01(distToEdge / halfSpan);
  } else {
    band = 'high';
    confidence = clamp01((thresholds.medium - fogScore) / 0.25);
  }

  return { band, confidence, fogScore, isUnsafe: false };
}