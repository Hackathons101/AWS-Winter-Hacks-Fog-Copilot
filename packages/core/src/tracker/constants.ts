import type { Cls } from '@fog/contracts';

export const LITE_DEFAULTS = {
  windowFrames: 5, // detection results, not wall-clock time
  minPresent: 4, // lead vehicle must appear in at least 4 of the 5 entries
  growthRatio: 1.1, // recent height must be >= 110% of earlier height
  minBoxH: 0.05, // normalised; ignore tiny, noisy boxes
  vehicleClasses: ['car', 'truck', 'bus', 'two_wheeler', 'auto_rickshaw', 'person'] as Cls[],
};

export type LiteParams = typeof LITE_DEFAULTS;