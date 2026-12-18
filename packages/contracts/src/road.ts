import type { Ms } from './frame';
import type { VehicleState } from './vehicle';
export interface RoadContext {
  t: Ms; status: 'ok' | 'stale' | 'unavailable';
  nextBend: { distanceM: number; radiusM: number } | null;
}
export interface RoadContextProvider { get(v: VehicleState): Promise<RoadContext> }