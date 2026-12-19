import type { Alert, AlertArbiter, RiskAssessment, Severity } from '@fog/contracts';
import { describeRisk } from './messages';

const RANK: Record<Severity, number> = { none: 0, info: 1, caution: 2, critical: 3 };
const TTL_MS: Record<Severity, number> = { none: 0, info: 3000, caution: 4000, critical: 6000 };

export interface ArbiterOptions {
  deescalateMs: number; // a lower severity is held back until the higher one has been absent this long
  cooldownMs: number; // minimum gap between two alerts with the same messageKey
}
export const ARBITER_DEFAULTS: ArbiterOptions = { deescalateMs: 3000, cooldownMs: 10_000 };

/**
 * Priority critical > caution > info. Escalates immediately, de-escalates only after
 * `deescalateMs` stable, cooldown per messageKey. Pure: the clock is RiskAssessment.t.
 */
export class DefaultAlertArbiter implements AlertArbiter {
  private active: { rank: number; seenT: number } | null = null;
  private lastSpoken = new Map<string, number>();
  private seq = 0;

  constructor(private readonly opts: ArbiterOptions = ARBITER_DEFAULTS) {}

  push(r: RiskAssessment): Alert | null {
    const now = r.t;
    const rank = RANK[r.severity];
    const msg = rank > 0 ? describeRisk(r) : null;

    if (!msg) {
      this.release(now);
      return null;
    }

    // De-escalation: hold back a lower severity while the higher one was seen recently.
    if (this.active && rank < this.active.rank) {
      if (now - this.active.seenT < this.opts.deescalateMs) return null;
      this.active = null;
    }
    this.active = { rank, seenT: now }; // escalation or same level: take over / refresh

    const last = this.lastSpoken.get(msg.messageKey);
    if (last !== undefined && now - last < this.opts.cooldownMs) return null;
    this.lastSpoken.set(msg.messageKey, now);

    return {
      id: `alert-${++this.seq}`,
      severity: r.severity,
      messageKey: msg.messageKey,
      params: msg.params,
      t: now,
      ttlMs: TTL_MS[r.severity],
    };
  }

  /** Call between trips so old cooldowns and state don't leak into the next run. */
  reset(): void {
    this.active = null;
    this.lastSpoken.clear();
  }

  private release(now: number): void {
    if (this.active && now - this.active.seenT >= this.opts.deescalateMs) this.active = null;
  }
}