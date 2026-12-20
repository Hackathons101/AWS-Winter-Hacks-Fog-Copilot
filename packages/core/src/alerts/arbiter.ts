import type { Alert, AlertArbiter, RiskAssessment, Severity } from '@fog/contracts';
import { describeRisk } from './messages';

const RANK: Record<Severity, number> = { none: 0, info: 1, caution: 2, critical: 3 };

export interface ArbiterOptions {
  deescalateMs: number; // every alert stays active this long, then it de-escalates (pops off)
  cooldownMs: number; // minimum gap between two alerts with the same messageKey
}
export const ARBITER_DEFAULTS: ArbiterOptions = { deescalateMs: 3000, cooldownMs: 10_000 };

/** An arbiter that also exposes the set of alerts that are currently active. */
export interface ActiveAlertArbiter extends AlertArbiter {
  /** Active alerts at `now` (same clock as RiskAssessment.t), highest rank first, then oldest first. */
  active(now: number): Alert[];
}

/** Display / audio order: higher rank first, then earlier arrival first. */
export function compareAlerts(a: Alert, b: Alert): number {
  return RANK[b.severity] - RANK[a.severity] || a.t - b.t;
}

/**
 * Alert rules
 *  - Alerts of any rank can be active together, kept in decreasing order of rank
 *    (same rank: earlier arrival first).
 *  - When an alert arrives, every active alert with a LOWER rank is popped. Equal and higher
 *    ranks stay, so a lower-rank alert arriving under a higher one simply stacks below it.
 *  - Every alert de-escalates (expires) `deescalateMs` after it arrives.
 *  - Cooldown per messageKey so the same message is not repeated too often.
 * Pure: the clock is RiskAssessment.t.
 */
export class DefaultAlertArbiter implements ActiveAlertArbiter {
  private activeAlerts: Alert[] = []; // always sorted with compareAlerts
  private lastSpoken = new Map<string, number>();
  private seq = 0;

  constructor(private readonly opts: ArbiterOptions = ARBITER_DEFAULTS) {}

  push(r: RiskAssessment): Alert | null {
    const now = r.t;
    const rank = RANK[r.severity];
    this.prune(now);

    const msg = rank > 0 ? describeRisk(r) : null;
    if (!msg) return null;

    const last = this.lastSpoken.get(msg.messageKey);
    if (last !== undefined && now - last < this.opts.cooldownMs) return null;
    this.lastSpoken.set(msg.messageKey, now);

    const alert: Alert = {
      id: `alert-${++this.seq}`,
      severity: r.severity,
      messageKey: msg.messageKey,
      params: msg.params,
      t: now,
      ttlMs: this.opts.deescalateMs,
    };

    // Pop everything ranked below the new alert, then stack it in order.
    this.activeAlerts = this.activeAlerts.filter((a) => RANK[a.severity] >= rank);
    this.activeAlerts.push(alert);
    this.activeAlerts.sort(compareAlerts);
    return alert;
  }

  active(now: number): Alert[] {
    this.prune(now);
    return [...this.activeAlerts];
  }

  /** Call between trips so old cooldowns and state don't leak into the next run. */
  reset(): void {
    this.activeAlerts = [];
    this.lastSpoken.clear();
  }

  private prune(now: number): void {
    this.activeAlerts = this.activeAlerts.filter((a) => now - a.t < a.ttlMs);
  }
}