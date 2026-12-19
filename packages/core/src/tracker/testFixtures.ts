import type { Config, TrackedObject, VehicleState, VisBand, VisibilityResult, RoadContext } from '@fog/contracts';

export const makeCfg = (o: Partial<Config> = {}): Config => ({
  lang: 'en',
  sensitivity: 1,
  flags: { dehaze: false, roadContext: true, telemetry: false },
  thresholds: {
    reactionTimeS: 1.5,
    decelMps2: 3.5,
    visibleDistM: { low: 40, medium: 90, high: 150, unknown: 40 },
    cautionRatio: 0.7,
    ttcCriticalS: 3,
    bendRadiusM: 150,
    bendWarnS: 8,
    focalPx: 1000,
  },
  ...o,
});

export const makeVis = (band: VisBand): VisibilityResult => ({ frameId: 0, t: 0, band, confidence: 0.9, inferMs: 1 });

export const makeVehicle = (kmh: number | null, t = 10_000): VehicleState => ({
  t, lat: 0, lon: 0, speedMps: kmh == null ? null : kmh / 3.6, headingDeg: 0, accuracyM: 5, source: 'gps',
});

export const makeRoad = (o: Partial<RoadContext> = {}): RoadContext => ({ t: 0, status: 'ok', nextBend: null, ...o });

export const makeObj = (o: Partial<TrackedObject> = {}): TrackedObject => ({
  id: 0, cls: 'car', box: [0.45, 0.6, 0.1, 0.3], distM: null, closingMps: null, ttcS: null,
  inPath: true, stopped: false, ...o,
});
