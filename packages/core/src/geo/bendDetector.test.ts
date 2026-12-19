import { describe, expect, it } from 'vitest';
import {
  angleDiffDeg,
  circumcircleRadiusM,
  findNextBendFromWays,
  type GeoPoint,
} from './bendDetector';

function stepNorth(start: GeoPoint, meters: number): GeoPoint {
  return { lat: start.lat + meters / 110_540, lon: start.lon };
}

function stepEast(start: GeoPoint, meters: number): GeoPoint {
  const cosLat = Math.cos((start.lat * Math.PI) / 180);
  return { lat: start.lat, lon: start.lon + meters / (111_320 * cosLat) };
}

describe('bendDetector', () => {
  it('wraps angleDiffDeg across 0/360 correctly', () => {
    expect(angleDiffDeg(355, 5)).toBeCloseTo(10, 5);
    expect(angleDiffDeg(90, 270)).toBeCloseTo(180, 5);
  });

  it('returns Infinity for a straight line', () => {
    const p1: GeoPoint = { lat: 28.6, lon: 77.2 };
    const p2 = stepNorth(p1, 20);
    const p3 = stepNorth(p1, 40);
    expect(circumcircleRadiusM(p1, p2, p3)).toBe(Infinity);
  });

  it('returns null on a straight highway', () => {
    const start: GeoPoint = { lat: 28.6, lon: 77.2 };
    const straight = Array.from({ length: 20 }, (_, i) => stepNorth(start, i * 25));
    expect(findNextBendFromWays([straight], start.lat, start.lon, 0)).toBeNull();
  });

  it('detects a sharp 90-degree bend ahead', () => {
    const start: GeoPoint = { lat: 28.6, lon: 77.2 };
    const corner = stepNorth(start, 180);
    const way: GeoPoint[] = [
      ...Array.from({ length: 10 }, (_, i) => stepNorth(start, i * 20)),
      ...Array.from({ length: 6 }, (_, i) => stepEast(corner, (i + 1) * 20)),
    ];

    const bend = findNextBendFromWays([way], start.lat, start.lon, 0);
    expect(bend).not.toBeNull();
    expect(bend!.distanceM).toBeGreaterThan(150);
    expect(bend!.distanceM).toBeLessThan(210);
    expect(bend!.radiusM).toBeLessThan(100);
  });

  it('works when OSM way vertices are stored opposite to heading', () => {
    const start: GeoPoint = { lat: 28.6, lon: 77.2 };
    const corner = stepNorth(start, 160);
    const way: GeoPoint[] = [
      ...Array.from({ length: 9 }, (_, i) => stepNorth(start, i * 20)),
      ...Array.from({ length: 5 }, (_, i) => stepEast(corner, (i + 1) * 20)),
    ].reverse();

    const bend = findNextBendFromWays([way], start.lat, start.lon, 0);
    expect(bend).not.toBeNull();
    expect(bend!.distanceM).toBeGreaterThan(130);
    expect(bend!.distanceM).toBeLessThan(190);
  });
});