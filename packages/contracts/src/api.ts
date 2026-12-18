import type { TelemetryEvent } from './telemetry';
export interface RoadContextRequest { lat: number; lon: number; headingDeg: number; lookaheadM: number }
export interface RoadContextResponse { nextBend: { distanceM: number; radiusM: number } | null; source: string }
export interface TelemetryRequest { deviceId: string; events: TelemetryEvent[] }
export interface TelemetryResponse { accepted: number }