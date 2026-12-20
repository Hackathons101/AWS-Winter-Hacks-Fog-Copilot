import { describe, it, expect } from 'vitest';
import type { RiskAssessment, Severity } from '@fog/contracts';
import { DefaultAlertArbiter } from './arbiter';

const ra = (severity: Severity, reason: RiskAssessment['reason'], t: number): RiskAssessment => ({
  t, severity, reason, stoppingDistM: 30, visibleDistM: 90, hazards: [],
});
const lead = (t: number) => ra('caution', 'hazard_ahead', t); // caution, key: lead_vehicle_closing
const bend = (t: number) => ra('caution', 'bend_ahead', t); // caution, key: bend_ahead
const tooFast = (t: number) => ra('critical', 'speed_vs_visibility', t); // critical, key: speed_too_high
const lowVis = (t: number) => ra('info', 'speed_vs_visibility', t); // info
const nominal = (t: number) => ra('none', 'nominal', t);

const severities = (arb: DefaultAlertArbiter, now: number) => arb.active(now).map((a) => a.severity);
const keys = (arb: DefaultAlertArbiter, now: number) => arb.active(now).map((a) => a.messageKey);

describe('DefaultAlertArbiter', () => {
  it('nominal -> null, nothing active', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(nominal(0))).toBeNull();
    expect(arb.active(0)).toEqual([]);
  });

  it('first caution emits with key, params, ttl and becomes active', () => {
    const arb = new DefaultAlertArbiter();
    const a = arb.push(lead(0))!;
    expect(a).toMatchObject({ severity: 'caution', messageKey: 'lead_vehicle_closing', t: 0 });
    expect(a.ttlMs).toBeGreaterThan(0);
    expect(a.params).toMatchObject({ stoppingM: 30, visibleM: 90 });
    expect(arb.active(0)).toEqual([a]);
  });

  it('every rank de-escalates after the same 3 s', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(lowVis(0))!.ttlMs).toBe(3000);
    expect(new DefaultAlertArbiter().push(lead(0))!.ttlMs).toBe(3000);
    expect(new DefaultAlertArbiter().push(tooFast(0))!.ttlMs).toBe(3000);
  });

  it('cooldown: same key is quiet for 10 s, then repeats', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(lead(0))).not.toBeNull();
    expect(arb.push(lead(5000))).toBeNull();
    expect(arb.push(lead(9999))).toBeNull();
    expect(arb.push(lead(10_000))).not.toBeNull();
  });

  it('different keys at the same rank stack together', () => {
    const arb = new DefaultAlertArbiter();
    expect(arb.push(lead(0))).not.toBeNull();
    expect(arb.push(bend(100))?.messageKey).toBe('bend_ahead');
    expect(keys(arb, 100)).toEqual(['lead_vehicle_closing', 'bend_ahead']); // same rank: earlier first
  });

  it('a higher rank arriving pops every lower-rank alert', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    arb.push(bend(100));
    arb.push(lowVis(200)); // lower rank: stacks below the cautions
    expect(severities(arb, 200)).toEqual(['caution', 'caution', 'info']);
    expect(arb.push(tooFast(500))).toMatchObject({ severity: 'critical', messageKey: 'speed_too_high' });
    expect(severities(arb, 500)).toEqual(['critical']);
  });

  it('a lower rank arriving under a higher one is not held back: it stacks below', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    expect(arb.push(lead(1000))?.messageKey).toBe('lead_vehicle_closing');
    expect(arb.push(lowVis(1100))).not.toBeNull();
    expect(severities(arb, 1100)).toEqual(['critical', 'caution', 'info']);
  });

  it('an equal rank does not pop the alerts already there', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    arb.push(bend(50));
    expect(arb.active(50)).toHaveLength(2);
  });

  it('a caution arriving pops an info alert that was already active', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lowVis(0));
    arb.push(lead(100));
    expect(severities(arb, 100)).toEqual(['caution']);
  });

  it('active() is ordered by rank, then arrival', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    arb.push(lead(100));
    arb.push(bend(200));
    arb.push(lowVis(300));
    expect(arb.active(300).map((a) => [a.severity, a.messageKey])).toEqual([
      ['critical', 'speed_too_high'],
      ['caution', 'lead_vehicle_closing'],
      ['caution', 'bend_ahead'],
      ['info', expect.any(String)],
    ]);
  });

  it('alerts expire 3 s after they arrived', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    arb.push(bend(1000));
    expect(arb.active(2999)).toHaveLength(2);
    expect(keys(arb, 3000)).toEqual(['bend_ahead']); // lead is gone, bend has 1 s left
    expect(arb.active(4000)).toEqual([]);
  });

  it('a popped alert still obeys its cooldown', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    arb.push(tooFast(100)); // pops lead
    expect(arb.push(lead(5000))).toBeNull();
    expect(arb.push(lead(10_000))).not.toBeNull();
  });

  it('a "none" assessment does not clear or pop active alerts', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    expect(arb.push(nominal(1000))).toBeNull();
    expect(keys(arb, 1000)).toEqual(['lead_vehicle_closing']);
  });

  it('a repeated higher rank suppressed by cooldown does not pop or duplicate anything', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    arb.push(lead(500));
    expect(arb.push(tooFast(2000))).toBeNull();
    expect(severities(arb, 2000)).toEqual(['critical', 'caution']);
  });

  it('reset() clears cooldowns and active alerts', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(tooFast(0));
    arb.reset();
    expect(arb.active(0)).toEqual([]);
    expect(arb.push(tooFast(100))).not.toBeNull();
  });

  it('active() returns a copy, so callers cannot change the arbiter state', () => {
    const arb = new DefaultAlertArbiter();
    arb.push(lead(0));
    arb.active(0).length = 0;
    expect(arb.active(0)).toHaveLength(1);
  });

  it('ids are unique', () => {
    const arb = new DefaultAlertArbiter();
    const a = arb.push(lead(0))!;
    const b = arb.push(bend(10))!;
    expect(a.id).not.toBe(b.id);
  });
});