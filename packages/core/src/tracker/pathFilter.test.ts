import { describe, it, expect } from 'vitest';
import { isInPath } from './pathFilter';

// Boxes are [x, y, w, h], normalised. Width 0.1, so centreX = x + 0.05.
const box = (centreX: number, bottomY: number): [number, number, number, number] =>
  [centreX - 0.05, bottomY - 0.2, 0.1, 0.2];

describe('isInPath', () => {
  it('a centred box is in path at any height', () => {
    for (const b of [0.25, 0.5, 0.75, 1.0]) expect(isInPath(box(0.5, b))).toBe(true);
  });

  it('bottom edge (y = 1.0): 10% to 90%, edges inclusive', () => {
    expect(isInPath(box(0.1, 1.0))).toBe(true);
    expect(isInPath(box(0.9, 1.0))).toBe(true);
    expect(isInPath(box(0.09, 1.0))).toBe(false);
    expect(isInPath(box(0.91, 1.0))).toBe(false);
  });

  it('middle (y = 0.5): 35% to 65%', () => {
    expect(isInPath(box(0.35, 0.5))).toBe(true);
    expect(isInPath(box(0.65, 0.5))).toBe(true);
    expect(isInPath(box(0.34, 0.5))).toBe(false);
    expect(isInPath(box(0.66, 0.5))).toBe(false);
  });

  it('adjacent-lane positions are out of path', () => {
    expect(isInPath(box(0.28, 0.5))).toBe(false);
    expect(isInPath(box(0.72, 0.5))).toBe(false);
    expect(isInPath(box(0.05, 1.0))).toBe(false);
  });

  it('ignores boxes whose bottom is above y = 0.2', () => {
    expect(isInPath([0.45, 0.0, 0.1, 0.15])).toBe(false);
  });

  it('clamps a box that runs past the bottom of the frame', () => {
    expect(isInPath([0.45, 0.9, 0.1, 0.3])).toBe(true);
  });
});