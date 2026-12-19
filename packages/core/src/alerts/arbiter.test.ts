import { describe, it, expect } from 'vitest';
import type { RiskAssessment, Severity } from '@fog/contracts';
import { DefaultAlertArbiter } from './arbiter';

const ra = (severity: Severity, reason: RiskAssessment['reason'], t: number): RiskAssessment => ({
  t, severity, reason, stoppingDistM: 30, visibleDistM: 90, hazards: [],
});
const lead = (t: number) => ra('caution', 'hazard_ahead', t);
const bend = (t: number) => ra('caution', 'bend_ahead', t);
const tooFast = (t: number) => ra('critical', 'speed_vs_visibility', t);
const nominal = (t: number) => ra('none', 'nominal', t);

describe('DefaultAlertArbiter', () => {
  it('nominal -> null', () => expect(new DefaultAlertArbiter().push(nominal(0))).toBeNull());

  it('first caution emits with key, params, ttl', () => {
    const a = new DefaultAlertArbiter().push(lead(0))!;
    expect(a).toMatchObject({ severity: 'caution', messageKey: 'lead_vehicle_closing', t: 0 });
    expect(a.ttlMs).toBeGreaterThan(0);
    expect(a.params).toMatchObject({ stoppingM: 30, visibleM: 90 });
  });

  it('cooldown: same key is quiet for 10 s, then repeats', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(lead(0))).not.toBeNull();
    expect(arb.push(lead(5000))).toBeNull();
    expect(arb.push(lead(9999))).toBeNull();
    expect(arb.push(lead(10_000))).not.toBeNull();
  });

  it('different keys at the same level are independent', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(lead(0))).not.toBeNull();
    expect(arb.push(bend(100))?.messageKey).toBe('bend_ahead');
  });

  it('escalates immediately', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    expect(arb.push(tooFast(500))).toMatchObject({ severity: 'critical', messageKey: 'speed_too_high' });
  });

  it('holds a lower severity for 3 s after the higher one, then allows it', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    expect(arb.push(lead(1000))).toBeNull();
    expect(arb.push(lead(2999))).toBeNull();
    expect(arb.push(lead(3100))?.messageKey).toBe('lead_vehicle_closing');
  });

  it('a repeated higher severity refreshes the hold', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    expect(arb.push(tooFast(2000))).toBeNull(); // cooldown, but still seen
    expect(arb.push(lead(3100))).toBeNull(); // only 1.1 s since critical was last seen
  });

  it('a stable "none" releases the hold', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    expect(arb.push(nominal(1000))).toBeNull();
    expect(arb.push(lead(1500))).toBeNull(); // released too early: still held
    expect(arb.push(nominal(4000))).toBeNull();
    expect(arb.push(lead(4100))).not.toBeNull();
  });

  it('reset() clears cooldowns and hold', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    arb.reset();
    expect(arb.push(tooFast(100))).not.toBeNull();
  });

  it('ids are unique', () => {
    const arb = new DefaultAlertArbiter();
    const a = arb.push(lead(0))!;
    const b = arb.push(bend(10))!;
    expect(a.id).not.toBe(b.id);
  });
});