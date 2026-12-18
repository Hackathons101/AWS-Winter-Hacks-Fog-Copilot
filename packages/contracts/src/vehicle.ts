import type { Ms } from './frame';
export interface VehicleState {
  t: Ms; lat: number; lon: number; speedMps: number | null; headingDeg: number | null;
  accuracyM: number; source: 'gps' | 'replay' | 'derived';
}
export interface GpsSource { start(cb: (s: VehicleState) => void): Promise<void>; stop(): void }