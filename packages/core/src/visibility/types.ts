import type { VisBand } from '@fog/contracts';

/** Plain RGBA pixel buffer (avoids depending on browser ImageData global). */
export interface RgbaFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Six physics-inspired fog cues + meanLuma (used by safety guards). */
export interface VisibilityFeatures {
  meanLuma: number;
  lumaStd: number;
  edgeDensity: number;
  darkChannelMean: number;
  darkChannelP95: number;
  upperHalfBrightness: number;
  meanSaturation: number;
}

/** Output of the single-frame classifier before temporal smoothing. */
export interface RawVisibilityEstimate {
  band: VisBand;
  confidence: number;
  fogScore: number;
  isUnsafe: boolean;
}