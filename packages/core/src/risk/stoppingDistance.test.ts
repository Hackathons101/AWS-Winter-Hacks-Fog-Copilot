import { describe, it, expect } from 'vitest';
import { stoppingDistM, maxSafeSpeedMps } from './stoppingDistance';

const TR = 1.5, A = 3.5;
describe('stoppingDistM', () => {
  it.each([20, 40, 60, 80])('%i km/h matches v*tr + v^2/2a', (kmh) => {
    const v = kmh / 3.6;
    expect(stoppingDistM(v, TR, A)).toBeCloseTo(v * TR + (v * v) / (2 * A), 6);
  });
  it('known value at 40 km/h ~ 34.3 m', () => expect(stoppingDistM(40 / 3.6, TR, A)).toBeCloseTo(34.3, 1));
  it('zero speed -> 0', () => expect(stoppingDistM(0, TR, A)).toBe(0));
});
describe('maxSafeSpeedMps', () => {
  it.each([20, 40, 60, 80])('is the inverse at %i km/h', (kmh) => {
    const v = kmh / 3.6;
    expect(maxSafeSpeedMps(stoppingDistM(v, TR, A), TR, A)).toBeCloseTo(v, 6);
  });
  it('non-positive visibility -> 0', () => expect(maxSafeSpeedMps(0, TR, A)).toBe(0));
});
