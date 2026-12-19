export const VISIBILITY_DEFAULTS = {
  /** Crop top 20% (sky/stickers) and bottom 15% (hood/dashboard). */
  roiTop: 0.2,
  roiBottom: 0.85,

  /** 3x3 Sobel magnitude threshold on [0..1] luminance (max possible ~4.0). */
  edgeThreshold: 0.25,

  /** Non-overlapping patch size (px) for Dark Channel Prior. */
  darkPatchSize: 5,

  /** Frame-quality guards: trip -> 'unknown' (conservative 40 m in risk engine). */
  safety: {
    minMeanLuma: 0.1,      // night / tunnel / covered lens
    maxMeanLuma: 0.9,      // whiteout glare / overexposure
    minEdgeDensity: 0.005, // blank / smeared lens
  },

  /** Anchor values for normalizing each feature into a [0..1] fog sub-score. */
  featureRanges: {
    // Higher in clear air, lower in fog
    lumaStd: { clear: 0.24, fog: 0.07 },
    edgeDensity: { clear: 0.2, fog: 0.03 },
    meanSaturation: { clear: 0.35, fog: 0.08 },

    // Lower in clear air, higher in fog
    darkChannelMean: { clear: 0.12, fog: 0.62 },
    darkChannelP95: { clear: 0.35, fog: 0.85 },
    upperHalfBrightness: { clear: 0.45, fog: 0.8 },
  },

  /** Relative importance of each feature (sums to 1.00). */
  weights: {
    lumaStd: 0.22,
    edgeDensity: 0.24,
    darkChannelMean: 0.22,
    darkChannelP95: 0.12,
    upperHalfBrightness: 0.05, // low weight so sunny clear skies don't look foggy
    meanSaturation: 0.15,
  },

  /** fogScore thresholds -> 'low' | 'medium' | 'high'. */
  thresholds: {
    low: 0.62,
    medium: 0.36,
  },

  /** Temporal stabilization: 15-sample window (~3.75 s at 4 Hz) + 3-hit hysteresis. */
  smoother: {
    windowSize: 15,
    confirmCount: 3,
  },
};

export type VisibilityParams = typeof VISIBILITY_DEFAULTS;