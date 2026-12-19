import type { DetectionResult } from './detection';
import type { VehicleState } from './vehicle';
import type { TrackedObject } from './risk';

export interface Tracker {
  update(res: DetectionResult, vehicle: VehicleState | null): TrackedObject[];
  latest(): TrackedObject[];   // read by the 10 Hz risk tick
  reset(): void;
}