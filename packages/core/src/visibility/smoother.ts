import type { VisBand } from '@fog/contracts';
import { VISIBILITY_DEFAULTS, type VisibilityParams } from './constants';
import type { RawVisibilityEstimate } from './types';

interface SmootherSample {
  band: VisBand;
  confidence: number;
}

/** Earlier entries win ties (fail safe). */
const CONSERVATIVE_ORDER: readonly VisBand[] = ['unknown', 'low', 'medium', 'high'];

export class VisibilitySmoother {
  private window: SmootherSample[] = [];
  private committed: VisBand | null = null;
  private pending: VisBand | null = null;
  private pendingCount = 0;

  constructor(
    private readonly params: VisibilityParams['smoother'] = VISIBILITY_DEFAULTS.smoother
  ) {}

  public push(raw: RawVisibilityEstimate): { band: VisBand; confidence: number } {
    this.window.push({ band: raw.band, confidence: raw.confidence });
    while (this.window.length > this.params.windowSize) {
      this.window.shift();
    }

    const candidate = this.majorityBand();

    if (this.committed === null) {
      // First sample: emit immediately so the UI doesn't stay stuck
      this.committed = candidate;
    } else if (candidate === this.committed) {
      this.pending = null;
      this.pendingCount = 0;
    } else {
      if (candidate === this.pending) {
        this.pendingCount += 1;
      } else {
        this.pending = candidate;
        this.pendingCount = 1;
      }
      if (this.pendingCount >= this.params.confirmCount) {
        this.committed = candidate;
        this.pending = null;
        this.pendingCount = 0;
      }
    }

    const matching = this.window.filter((s) => s.band === this.committed);
    const confidence =
      this.committed === 'unknown' || matching.length === 0
        ? 0
        : matching.reduce((sum, s) => sum + s.confidence, 0) / matching.length;

    return { band: this.committed, confidence };
  }

  public reset(): void {
    this.window = [];
    this.committed = null;
    this.pending = null;
    this.pendingCount = 0;
  }

  private majorityBand(): VisBand {
    const counts: Record<VisBand, number> = { unknown: 0, low: 0, medium: 0, high: 0 };
    for (const sample of this.window) {
      counts[sample.band] += 1;
    }

    let best: VisBand = 'unknown';
    let bestCount = -1;
    for (const band of CONSERVATIVE_ORDER) {
      if (counts[band] > bestCount) {
        best = band;
        bestCount = counts[band];
      }
    }
    return best;
  }
}