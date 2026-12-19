import type { Config } from '@fog/contracts';

/** Default runtime config for the risk engine. */
export const DEFAULT_RISK_CONFIG: Config = {
  lang: 'en',
  sensitivity: 1, // 1 = default, higher warns earlier
  flags: { dehaze: false, roadContext: true, telemetry: false },
  thresholds: {
    reactionTimeS: 1.5,
    decelMps2: 3.5,
    visibleDistM: { low: 40, medium: 90, high: 150, unknown: 40 },
    cautionRatio: 0.7,
    ttcCriticalS: 3,
    bendRadiusM: 150,
    bendWarnS: 8,
    focalPx: 1000, // TODO: set from camera calibration (unused by the lite tracker)
  },
};