import type { Ms } from './frame';
import type { Detection, Cls } from './detection';
import type { VisibilityResult } from './visibility';
import type { VehicleState } from './vehicle';
import type { RoadContext } from './road';
import type { Config } from './config';

export type Severity = 'none' | 'info' | 'caution' | 'critical';

export interface TrackedObject {
  id: number; cls: Cls; box: Detection['box']; distM: number | null;
  closingMps: number | null; ttcS: number | null; inPath: boolean; stopped: boolean;
  approaching?: boolean;
}

export interface RiskAssessment {
  t: Ms; severity: Severity;
  reason: 'speed_vs_visibility' | 'hazard_ahead' | 'stopped_vehicle' | 'bend_ahead' | 'sensor_failure' | 'nominal';
  stoppingDistM: number; visibleDistM: number; suggestedSpeedKmh?: number; hazards: TrackedObject[];
}

export interface RiskEngine {
  assess(i: { objects: TrackedObject[]; vis: VisibilityResult; vehicle: VehicleState; road: RoadContext; cfg: Config ; now: Ms; lastDetectionTime: Ms }): RiskAssessment;
}