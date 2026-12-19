import { bearingDeg, haversineDistanceM } from './kinematics';

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface NextBend {
  distanceM: number;
  radiusM: number;
}

export interface BendDetectorOptions {
  /** Only consider bends closer than this distance ahead (meters). */
  lookaheadM?: number;
  /** Report the first bend tighter than this turning radius (meters). */
  maxBendRadiusM?: number;
  /** Minimum chord spacing when sampling road vertices (meters) to filter jitter. */
  sampleSpacingM?: number;
  /** Maximum heading difference between vehicle and road tangent (degrees). */
  maxHeadingDiffDeg?: number;
  /** Reject road ways whose closest vertex is farther than this (meters). */
  maxSnapDistanceM?: number;
}

/** Smallest angular difference [0..180] between two compass bearings. */
export function angleDiffDeg(a: number, b: number): number {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/**
 * Turning radius (meters) of the circumcircle through three WGS84 points.
 * Returns Infinity if the points are collinear or too close together.
 */
export function circumcircleRadiusM(
  p1: GeoPoint,
  p2: GeoPoint,
  p3: GeoPoint
): number {
  const cosLat = Math.cos((p2.lat * Math.PI) / 180);
  const toXY = (p: GeoPoint) => ({
    x: (p.lon - p2.lon) * 111_320 * cosLat,
    y: (p.lat - p2.lat) * 110_540,
  });

  const aPt = toXY(p1);
  const cPt = toXY(p3);
  const a = Math.hypot(aPt.x, aPt.y);
  const b = Math.hypot(cPt.x, cPt.y);
  const c = Math.hypot(cPt.x - aPt.x, cPt.y - aPt.y);
  const twiceArea = Math.abs(aPt.x * cPt.y - aPt.y * cPt.x);

  if (twiceArea < 1e-3 || a < 1 || b < 1 || c < 1) {
    return Infinity;
  }
  return (a * b * c) / (2 * twiceArea);
}

interface SampledPoint {
  point: GeoPoint;
  distM: number;
}

function sampleForward(
  orderedPoints: readonly GeoPoint[],
  lookaheadM: number,
  sampleSpacingM: number
): SampledPoint[] {
  if (orderedPoints.length < 2) return [];
  const samples: SampledPoint[] = [{ point: orderedPoints[0], distM: 0 }];
  let totalDistM = 0;
  let lastSampleDistM = 0;

  for (let i = 1; i < orderedPoints.length; i++) {
    const prev = orderedPoints[i - 1];
    const curr = orderedPoints[i];
    totalDistM += haversineDistanceM(prev.lat, prev.lon, curr.lat, curr.lon);
    if (totalDistM - lastSampleDistM >= sampleSpacingM) {
      samples.push({ point: curr, distM: totalDistM });
      lastSampleDistM = totalDistM;
    }
    if (totalDistM >= lookaheadM) break;
  }

  return samples;
}

/**
 * Picks the road way best aligned with the vehicle's position and heading,
 * then finds the first upcoming curve tighter than maxBendRadiusM.
 */
export function findNextBendFromWays(
  ways: readonly (readonly GeoPoint[])[],
  lat: number,
  lon: number,
  headingDeg: number,
  opts: BendDetectorOptions = {}
): NextBend | null {
  const lookaheadM = opts.lookaheadM ?? 400;
  const maxBendRadiusM = opts.maxBendRadiusM ?? 250;
  const sampleSpacingM = opts.sampleSpacingM ?? 20;
  const maxHeadingDiffDeg = opts.maxHeadingDiffDeg ?? 65;
  const maxSnapDistanceM = opts.maxSnapDistanceM ?? 40;

  let bestScore = Infinity;
  let bestOrdered: GeoPoint[] | null = null;

  for (const way of ways) {
    if (way.length < 3) continue;

    let closestIdx = 0;
    let closestDist = Infinity;
    for (let i = 0; i < way.length; i++) {
      const d = haversineDistanceM(lat, lon, way[i].lat, way[i].lon);
      if (d < closestDist) {
        closestDist = d;
        closestIdx = i;
      }
    }
    if (closestDist > maxSnapDistanceM) continue;

    // Check forward direction (increasing index)
    if (closestIdx < way.length - 1) {
      const fwdBearing = bearingDeg(
        way[closestIdx].lat,
        way[closestIdx].lon,
        way[closestIdx + 1].lat,
        way[closestIdx + 1].lon
      );
      const diff = angleDiffDeg(headingDeg, fwdBearing);
      if (diff <= maxHeadingDiffDeg) {
        const score = closestDist + diff * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestOrdered = way.slice(closestIdx);
        }
      }
    }

    // Check reverse direction (OSM ways can run opposite to travel heading)
    if (closestIdx > 0) {
      const revBearing = bearingDeg(
        way[closestIdx].lat,
        way[closestIdx].lon,
        way[closestIdx - 1].lat,
        way[closestIdx - 1].lon
      );
      const diff = angleDiffDeg(headingDeg, revBearing);
      if (diff <= maxHeadingDiffDeg) {
        const score = closestDist + diff * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestOrdered = way.slice(0, closestIdx + 1).reverse();
        }
      }
    }
  }

  if (!bestOrdered) return null;

  const samples = sampleForward(bestOrdered, lookaheadM, sampleSpacingM);
  for (let i = 1; i < samples.length - 1; i++) {
    const r = circumcircleRadiusM(
      samples[i - 1].point,
      samples[i].point,
      samples[i + 1].point
    );
    if (r <= maxBendRadiusM) {
      return {
        distanceM: Math.round(samples[i].distM),
        radiusM: Math.round(r),
      };
    }
  }

  return null;
}