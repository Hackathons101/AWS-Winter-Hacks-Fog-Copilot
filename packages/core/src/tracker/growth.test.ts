import { describe, it, expect } from 'vitest';
import { isGrowing } from './growth';

describe('isGrowing', () => {
  it('steady -> false', () => expect(isGrowing([0.2, 0.2, 0.2, 0.2, 0.2])).toBe(false));
  it('steady growth -> true', () => expect(isGrowing([0.1, 0.11, 0.12, 0.13, 0.14])).toBe(true));
  it('one jittery frame inside a growing run -> true', () =>
    expect(isGrowing([0.1, 0.12, 0.09, 0.13, 0.14])).toBe(true));
  it('null gap with 4 present -> true', () => expect(isGrowing([0.1, null, 0.11, 0.13, 0.14])).toBe(true));
  it('shrinking -> false', () => expect(isGrowing([0.14, 0.13, 0.12, 0.11, 0.1])).toBe(false));
  it('fewer than 4 present -> false', () => expect(isGrowing([0.1, null, null, 0.2, 0.3])).toBe(false));
  it('tiny boxes -> false', () => expect(isGrowing([0.02, 0.03, 0.04, 0.05, 0.06])).toBe(false));
});
