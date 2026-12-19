import { describe, expect, it } from 'vitest';
import type { VehicleState } from '@fog/contracts';
import {
  bearingDeg,
  deriveMotion,
  haversineDistanceM,
  speedMpsToKmh,
} from './kinematics';

describe('kinematics', () => {
  it('computes ~111 m per 0.001 deg latitude', () => {
    const d = haversineDistanceM(28.6139, 77.209, 28.6149, 77.209);
    expect(d).toBeGreaterThan(110);
    expect(d).toBeLessThan(113);
  });

  it('computes cardinal bearings', () => {
    expect(bearingDeg(28.0, 77.0, 28.01, 77.0)).toBeCloseTo(0, 1);
    expect(bearingDeg(28.0, 77.0, 28.0, 77.01)).toBeCloseTo(90, 0);
  });

  it('derives speed and heading when GPS leaves them null', () => {
    const prev: VehicleState = {
      t: 1000,
      lat: 28.6139,
      lon: 77.209,
      speedMps: null,
      headingDeg: null,
      accuracyM: 5,
      source: 'gps',
    };
    const next: VehicleState = {
      t: 11000,
      lat: 28.6149,
      lon: 77.209,
      speedMps: null,
      headingDeg: null,
      accuracyM: 5,
      source: 'gps',
    };
    const out = deriveMotion(prev, next);
    expect(out.source).toBe('derived');
    expect(out.speedMps).toBeCloseTo(11.12, 1);
    expect(out.headingDeg).toBeCloseTo(0, 1);
  });

  it('ignores sub-threshold GPS jitter', () => {
    const prev: VehicleState = {
      t: 1000,
      lat: 28.6139,
      lon: 77.209,
      speedMps: null,
      headingDeg: null,
      accuracyM: 10,
      source: 'gps',
    };
    const next: VehicleState = {
      t: 2000,
      lat: 28.61391,
      lon: 77.209,
      speedMps: null,
      headingDeg: null,
      accuracyM: 10,
      source: 'gps',
    };
    const out = deriveMotion(prev, next);
    expect(out.speedMps).toBeNull();
    expect(out.headingDeg).toBeNull();
    expect(out.source).toBe('gps');
  });

  it('converts m/s to km/h', () => {
    expect(speedMpsToKmh(10)).toBeCloseTo(36, 5);
    expect(speedMpsToKmh(null)).toBeNull();
  });
});