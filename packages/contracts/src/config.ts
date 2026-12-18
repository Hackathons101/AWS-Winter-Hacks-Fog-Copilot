import type { VisBand } from './visibility';
export interface Thresholds {
  reactionTimeS: number;          // 1.5
  decelMps2: number;              // 3.5
  visibleDistM: Record<VisBand, number>; // low 40, medium 90, high 150, unknown 40
  cautionRatio: number;           // 0.7
  ttcCriticalS: number;           // 3
  bendRadiusM: number;            // 150
  bendWarnS: number;              // 8
  focalPx: number;                // camera focal length in pixels
}
export interface Config {
  lang: 'en' | 'hi'; sensitivity: number;
  flags: { dehaze: boolean; roadContext: boolean; telemetry: boolean };
  thresholds: Thresholds;
}