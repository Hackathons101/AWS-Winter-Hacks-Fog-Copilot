import { describe, it, expect } from 'vitest';
import type { RiskAssessment, Severity } from '@fog/contracts';
import { MESSAGES, MESSAGE_KEYS, describeRisk, formatMessage } from './messages';

const ra = (severity: Severity, reason: RiskAssessment['reason'], extra: Partial<RiskAssessment> = {}): RiskAssessment => ({
  t: 0, severity, reason, stoppingDistM: 34.3, visibleDistM: 90, hazards: [], ...extra,
});

describe('messages', () => {
  it('every key exists in both languages and is non-empty', () => {
    for (const k of MESSAGE_KEYS) {
      expect(MESSAGES.en[k].length).toBeGreaterThan(0);
      expect(MESSAGES.hi[k].length).toBeGreaterThan(0);
    }
  });
  it('never says or implies the road is clear', () => {
    for (const k of MESSAGE_KEYS) {
      expect(MESSAGES.en[k]).not.toMatch(/\b(clear|all good|no danger|no hazard)\b/i);
      expect(MESSAGES.hi[k]).not.toMatch(/साफ़?/);
    }
  });
  it('formatMessage handles unknown keys', () => expect(formatMessage('nope', 'en')).toBe(''));
});

describe('describeRisk', () => {
  it.each([
    ['critical', 'sensor_failure', 'sensor_failure'],
    ['caution', 'hazard_ahead', 'lead_vehicle_closing'],
    ['critical', 'hazard_ahead', 'hazard_ahead_critical'],
    ['caution', 'stopped_vehicle', 'stopped_vehicle'],
    ['critical', 'speed_vs_visibility', 'speed_too_high'],
    ['caution', 'speed_vs_visibility', 'speed_caution'],
    ['info', 'speed_vs_visibility', 'low_visibility'],
    ['caution', 'bend_ahead', 'bend_ahead'],
  ] as const)('%s + %s -> %s', (sev, reason, key) => {
    expect(describeRisk(ra(sev, reason))?.messageKey).toBe(key);
  });
  it('nominal / none -> null', () => {
    expect(describeRisk(ra('none', 'nominal'))).toBeNull();
    expect(describeRisk(ra('caution', 'nominal'))).toBeNull();
  });
  it('params carry rounded HUD numbers', () => {
    const d = describeRisk(ra('caution', 'speed_vs_visibility', { suggestedSpeedKmh: 73.4 }))!;
    expect(d.params).toEqual({ stoppingM: 34, visibleM: 90, suggestedKmh: 73 });
  });
});