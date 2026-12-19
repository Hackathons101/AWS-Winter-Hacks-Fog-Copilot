import type { VehicleState } from '@fog/contracts';

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Great-circle distance in meters between two WGS84 coordinates. */
export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial compass bearing [0..360) from point 1 to point 2. */
export function bearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Fills missing GPS speed/heading using displacement from a previous anchor fix.
 * Ignores tiny jitter smaller than max(minDistanceM, accuracyM * 0.5).
 */
export function deriveMotion(
  prev: VehicleState,
  next: VehicleState,
  minDistanceM = 3
): VehicleState {
  if (next.speedMps !== null && next.headingDeg !== null) {
    return next;
  }

  const dtS = (next.t - prev.t) / 1000;
  const distM = haversineDistanceM(prev.lat, prev.lon, next.lat, next.lon);
  const minMoveM = Math.max(minDistanceM, next.accuracyM * 0.5);

  if (dtS < 0.3 || distM < minMoveM) {
    return next;
  }

  const derivedSpeed = distM / dtS;
  const speedMps =
    next.speedMps ?? (derivedSpeed <= 70 ? derivedSpeed : null);
  const headingDeg =
    next.headingDeg ?? bearingDeg(prev.lat, prev.lon, next.lat, next.lon);

  if (speedMps === next.speedMps && headingDeg === next.headingDeg) {
    return next;
  }

  return {
    ...next,
    speedMps,
    headingDeg,
    source: 'derived',
  };
}

export function speedMpsToKmh(speedMps: number | null): number | null {
  return speedMps === null ? null : speedMps * 3.6;
}