import { describe, it, expect } from 'vitest';
import { isInPath } from './pathFilter';

describe('isInPath', () => {
  it('inside', () => expect(isInPath([0.45, 0.7, 0.1, 0.3])).toBe(true));
  it('outside (left of lane)', () => expect(isInPath([0.05, 0.7, 0.1, 0.3])).toBe(false));
  it('outside (above apex)', () => expect(isInPath([0.45, 0.2, 0.1, 0.2])).toBe(false));
  it('outside (too wide at mid height)', () => expect(isInPath([0.15, 0.55, 0.1, 0.2])).toBe(false));
  it('on the bottom edge', () => expect(isInPath([0.15, 0.7, 0.1, 0.3])).toBe(true));
  it('on the apex edge', () => expect(isInPath([0.35, 0.3, 0.1, 0.2])).toBe(true));
});
