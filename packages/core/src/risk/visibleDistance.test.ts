import { describe, it, expect } from 'vitest';
import { visibleDistM } from './visibleDistance';
import { makeCfg } from './testFixtures';

describe('visibleDistM', () => {
  const t = makeCfg().thresholds;
  it.each([['low', 40], ['medium', 90], ['high', 150], ['unknown', 40]] as const)('%s -> %i', (b, d) =>
    expect(visibleDistM(b, t)).toBe(d));
});
