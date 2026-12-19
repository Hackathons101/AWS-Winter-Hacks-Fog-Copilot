import { LITE_DEFAULTS, type LiteParams } from './constants';

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

/**
 * heights: oldest -> newest, null where no lead vehicle was present.
 * true if: non-null count >= minPresent
 *      AND mean(last 2 non-null) >= growthRatio * mean(first 2 non-null)
 *      AND every non-null value >= minBoxH
 */
export function isGrowing(
  heights: (number | null)[],
  p: Pick<LiteParams, 'minPresent' | 'growthRatio' | 'minBoxH'> = LITE_DEFAULTS,
): boolean {
  const v = heights.filter((h): h is number => h !== null);
  if (v.length < p.minPresent || v.length < 2) return false;
  if (v.some((h) => h < p.minBoxH)) return false;
  const early = mean(v.slice(0, 2));
  const recent = mean(v.slice(-2));
  return recent >= p.growthRatio * early - 1e-9;
}