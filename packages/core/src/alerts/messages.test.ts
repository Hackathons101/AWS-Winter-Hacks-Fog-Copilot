import { describe, it, expect } from 'vitest';
import type { Cls, RiskAssessment, Severity, TrackedObject } from '@fog/contracts';
import { MESSAGES, MESSAGE_KEYS, describeRisk, formatMessage } from './messages';

const ra = (severity: Severity, reason: RiskAssessment['reason'], extra: Partial<RiskAssessment> = {}): RiskAssessment => ({
  t: 0, severity, reason, stoppingDistM: 34.3, visibleDistM: 90, hazards: [], ...extra,
});
const tracked = (cls: Cls): TrackedObject => ({
  id: 0, cls, box: [0, 0, 1, 1], distM: 10, closingMps: 1, ttcS: 10, inPath: true, stopped: false,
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
    ['caution', 'stopped_object', 'stopped_object'],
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
  it.each([
    ['car', 'hazard_ahead_car', 'hazard_ahead_car_critical', 'stopped_car', 'stopped_car_critical'],
    ['truck', 'hazard_ahead_truck', 'hazard_ahead_truck_critical', 'stopped_truck', 'stopped_truck_critical'],
    ['bus', 'hazard_ahead_bus', 'hazard_ahead_bus_critical', 'stopped_bus', 'stopped_bus_critical'],
    ['two_wheeler', 'hazard_ahead_two_wheeler', 'hazard_ahead_two_wheeler_critical', 'stopped_two_wheeler', 'stopped_two_wheeler_critical'],
    ['person', 'hazard_ahead_person', 'hazard_ahead_person_critical', 'stopped_person', 'stopped_person_critical'],
    ['animal', 'hazard_ahead_animal', 'hazard_ahead_animal_critical', 'stopped_animal', 'stopped_animal_critical'],
    ['auto_rickshaw', 'hazard_ahead_auto_rickshaw', 'hazard_ahead_auto_rickshaw_critical', 'stopped_auto_rickshaw', 'stopped_auto_rickshaw_critical'],
  ] as const)('uses class-specific keys for %s', (cls, hazardKey, criticalHazardKey, stoppedKey, criticalStoppedKey) => {
    const hazards = [tracked(cls)];
    expect(describeRisk(ra('caution', 'hazard_ahead', { hazards }))?.messageKey).toBe(hazardKey);
    expect(describeRisk(ra('critical', 'hazard_ahead', { hazards }))?.messageKey).toBe(criticalHazardKey);
    expect(describeRisk(ra('caution', 'stopped_object', { hazards }))?.messageKey).toBe(stoppedKey);
    expect(describeRisk(ra('critical', 'stopped_object', { hazards }))?.messageKey).toBe(criticalStoppedKey);
  });
  it('uses the first hazard when selecting a class-specific message key', () => {
    const hazards = [tracked('truck'), tracked('car')];
    expect(describeRisk(ra('caution', 'hazard_ahead', { hazards }))?.messageKey).toBe('hazard_ahead_truck');
  });
  it('params carry rounded HUD numbers', () => {
    const d = describeRisk(ra('caution', 'speed_vs_visibility', { suggestedSpeedKmh: 73.4 }))!;
    expect(d.params).toEqual({ stoppingM: 34, visibleM: 90, suggestedKmh: 73 });
  });
});