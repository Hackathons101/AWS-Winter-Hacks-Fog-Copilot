import type { VisBand, Thresholds } from '@fog/contracts';

export function visibleDistM(band: VisBand, t: Thresholds): number {
  return t.visibleDistM[band];
}