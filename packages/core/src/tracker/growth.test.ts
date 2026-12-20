import { describe, it, expect } from 'vitest';
import { isGrowing } from './growth';
import { LITE_DEFAULTS } from './constants';

// Fixed parameters, so these cases keep their meaning when LITE_DEFAULTS is retuned.
const P = { minPresent: 4, growthRatio: 1.1, minBoxH: 0.05 };
const g = (heights: (number | null)[]) => isGrowing(heights, P);

describe('isGrowing (fixed params: 4 present, x1.1, min height 0.05)', () => {
  it('steady -> false', () => expect(g([0.2, 0.2, 0.2, 0.2, 0.2])).toBe(false));
  it('steady growth -> true', () => expect(g([0.1, 0.11, 0.12, 0.13, 0.14])).toBe(true));
  it('one jittery frame inside a growing run -> true', () =>
    expect(g([0.1, 0.12, 0.09, 0.13, 0.14])).toBe(true));
  it('null gap with 4 present -> true', () => expect(g([0.1, null, 0.11, 0.13, 0.14])).toBe(true));
  it('shrinking -> false', () => expect(g([0.14, 0.13, 0.12, 0.11, 0.1])).toBe(false));
  it('fewer than 4 present -> false', () => expect(g([0.1, null, null, 0.2, 0.3])).toBe(false));
  it('tiny boxes -> false', () => expect(g([0.02, 0.03, 0.04, 0.05, 0.06])).toBe(false));
  it('exactly the growth ratio -> true, just under -> false', () => {
    expect(g([0.1, 0.1, 0.11, 0.11])).toBe(true);
    expect(g([0.1, 0.1, 0.105, 0.105])).toBe(false);
  });
});

// These read LITE_DEFAULTS, so they follow whatever window and thresholds you tune it to.
describe('isGrowing (current LITE_DEFAULTS)', () => {
  const { windowFrames, minPresent, growthRatio } = LITE_DEFAULTS;
  const ramp = (len: number, from: number, to: number) =>
    Array.from({ length: len }, (_, i) => from + ((to - from) * i) / (len - 1));

  it('a full window growing well past the ratio -> true', () =>
    expect(isGrowing(ramp(windowFrames, 0.1, 0.1 * (growthRatio + 0.5)))).toBe(true));

  it('a full window of constant height -> false', () =>
    expect(isGrowing(Array(windowFrames).fill(0.2))).toBe(false));

  it('one frame fewer than minPresent -> false, even when growing', () => {
    const h: (number | null)[] = Array(windowFrames).fill(null);
    ramp(minPresent - 1, 0.1, 0.2).forEach((v, i) => (h[i] = v));
    expect(isGrowing(h)).toBe(false);
  });
});