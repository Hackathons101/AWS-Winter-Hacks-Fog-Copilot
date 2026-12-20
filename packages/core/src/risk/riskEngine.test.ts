import { describe, it, expect } from 'vitest';
import { DefaultRiskEngine } from './riskEngine';
import { makeCfg, makeVis, makeVehicle, makeRoad, makeObj } from './testFixtures';
import type { VisBand, TrackedObject, RoadContext } from '@fog/contracts';

const NOW = 10_000;
// Pass the same `engine` to several calls to simulate consecutive ticks; omit it for a fresh engine.
const run = (o: {
  kmh?: number | null; band?: VisBand; objects?: TrackedObject[]; road?: RoadContext; last?: number; vehicleT?: number;
  engine?: DefaultRiskEngine;
} = {}) =>
  (o.engine ?? new DefaultRiskEngine()).assess({
    objects: o.objects ?? [],
    vis: makeVis(o.band ?? 'high'),
    vehicle: makeVehicle(o.kmh === undefined ? 40 : o.kmh, o.vehicleT ?? NOW),
    road: o.road ?? makeRoad(),
    cfg: makeCfg(),
    now: NOW,
    lastDetectionTime: o.last ?? NOW,
  });

describe('DefaultRiskEngine', () => {
  it('stores the latest visibility result', () => {
    const engine = new DefaultRiskEngine();
    const firstVisibility = makeVis('medium');
    const currentVisibility = makeVis('low');
    const input = {
      objects: [],
      vehicle: makeVehicle(40, NOW),
      road: makeRoad(),
      cfg: makeCfg(),
      now: NOW,
      lastDetectionTime: NOW,
    };

    expect(engine.currentVisibility).toBeNull();
    engine.assess({ ...input, vis: firstVisibility });
    engine.assess({ ...input, vis: currentVisibility });
    expect(engine.currentVisibility).toBe(currentVisibility);
  });

  it('nominal when nothing fires', () => {
    const r = run();
    expect(r).toMatchObject({ severity: 'none', reason: 'nominal', hazards: [], visibleDistM: 150 });
    expect(r.suggestedSpeedKmh).toBeUndefined();
  });

  it('sensor failure -> critical', () =>
    expect(run({ last: NOW - 1500 })).toMatchObject({ severity: 'critical', reason: 'sensor_failure' }));

  it('approaching lead -> caution hazard_ahead', () => {
    const o = makeObj({ approaching: true });
    const r = run({ objects: [o] });
    expect(r).toMatchObject({ severity: 'caution', reason: 'hazard_ahead' });
    expect(r.hazards).toEqual([o]);
  });

  it('speed vs visibility: caution with suggested speed', () => {
    const r = run({ kmh: 60, band: 'medium' });
    expect(r).toMatchObject({ severity: 'caution', reason: 'speed_vs_visibility' });
    // max speed whose stopping distance fits the 90 m visible distance (~73.4 km/h)
    expect(r.suggestedSpeedKmh).toBeCloseTo(73.4, 1);
  });

  it('speed vs visibility: critical', () =>
    expect(run({ kmh: 80, band: 'medium' })).toMatchObject({ severity: 'critical', reason: 'speed_vs_visibility' }));

  it('info on the first assessment when band is low and slow', () =>
    expect(run({ kmh: 20, band: 'low' })).toMatchObject({ severity: 'info', reason: 'speed_vs_visibility' }));

  it('info when band drops to low while slow', () => {
    const engine = new DefaultRiskEngine();
    run({ kmh: 20, band: 'high', engine }); // establishes the previous band
    expect(run({ kmh: 20, band: 'low', engine })).toMatchObject({
      severity: 'info',
      reason: 'speed_vs_visibility',
    });
  });

  it('no repeat info while the band stays low', () => {
    const engine = new DefaultRiskEngine();
    run({ kmh: 20, band: 'high', engine });
    run({ kmh: 20, band: 'low', engine });
    expect(run({ kmh: 20, band: 'low', engine })).toMatchObject({ severity: 'none' });
  });

  it('info fires again when the band leaves low and comes back', () => {
    const engine = new DefaultRiskEngine();
    run({ kmh: 20, band: 'low', engine });
    expect(run({ kmh: 20, band: 'medium', engine })).toMatchObject({ severity: 'none' });
    expect(run({ kmh: 20, band: 'low', engine })).toMatchObject({ severity: 'info' });
  });

  it('bend ahead -> caution', () =>
    expect(run({ kmh: 40, band: 'medium', road: makeRoad({ nextBend: { distanceM: 80, radiusM: 100 } }) }))
      .toMatchObject({ severity: 'caution', reason: 'bend_ahead' }));

  it('approaching lead + too-fast speed -> critical', () => {
    const r = run({ kmh: 80, band: 'medium', objects: [makeObj({ approaching: true })] });
    expect(r).toMatchObject({ severity: 'critical', reason: 'speed_vs_visibility' });
    expect(r.suggestedSpeedKmh).toBeDefined();
  });

  it('priority: sensor failure beats other critical', () =>
    expect(run({ kmh: 80, band: 'medium', last: NOW - 2000 }).reason).toBe('sensor_failure'));

  it('priority: approaching lead beats speed caution and bend on a tie', () => {
    const r = run({
      kmh: 60, band: 'medium', objects: [makeObj({ approaching: true })],
      road: makeRoad({ nextBend: { distanceM: 80, radiusM: 100 } }),
    });
    expect(r.reason).toBe('hazard_ahead');
    expect(r.suggestedSpeedKmh).toBeDefined(); // still reported from the speed rule
  });

  it('priority: speed caution beats bend caution', () =>
    expect(run({ kmh: 60, band: 'medium', road: makeRoad({ nextBend: { distanceM: 80, radiusM: 100 } }) }).reason)
      .toBe('speed_vs_visibility'));

  it('null speed still reports an approaching lead', () => {
    const r = run({ kmh: null, band: 'low', objects: [makeObj({ approaching: true })],
      road: makeRoad({ nextBend: { distanceM: 10, radiusM: 50 } }) });
    expect(r).toMatchObject({ severity: 'caution', reason: 'hazard_ahead', stoppingDistM: 0, visibleDistM: 40 });
  });

  it('stale vehicle fix (>3s) is treated as null speed', () =>
    expect(run({ kmh: 80, band: 'medium', vehicleT: NOW - 3500 })).toMatchObject({ severity: 'none', stoppingDistM: 0 }));

  it('null speed: sensor failure still works', () =>
    expect(run({ kmh: null, last: NOW - 1200 }).reason).toBe('sensor_failure'));
});