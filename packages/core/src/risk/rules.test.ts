import { describe, it, expect } from 'vitest';
import { stoppingDistM } from './stoppingDistance';
import { visibleDistM } from './visibleDistance';
import {
  ruleSensorFailure, ruleApproachingLead, ruleSpeedVsVisibility, ruleBendAhead, type RuleCtx,
} from './rules';
import { makeCfg, makeVis, makeVehicle, makeRoad, makeObj } from './testFixtures';
import type { VisBand } from '@fog/contracts';

function ctx(o: { kmh?: number | null; band?: VisBand } & Partial<RuleCtx> = {}): RuleCtx {
  const { kmh = 40, band = 'medium', ...rest } = o;
  const cfg = makeCfg();
  const vMps = kmh == null ? null : kmh / 3.6;
  return {
    objects: [], vis: makeVis(band), vehicle: makeVehicle(kmh), road: makeRoad(), cfg,
    vMps,
    stopM: vMps == null ? null : stoppingDistM(vMps, 1.5, 3.5),
    visM: visibleDistM(band, cfg.thresholds),
    ...rest,
  };
}

describe('ruleSensorFailure', () => {
  it('fires when stale > 1000ms', () =>
    expect(ruleSensorFailure(ctx({ now: 5000, lastDetectionT: 3900 }))).toMatchObject({ severity: 'critical', reason: 'sensor_failure' }));
  it('quiet at exactly 1000ms', () => expect(ruleSensorFailure(ctx({ now: 5000, lastDetectionT: 4000 }))).toBeNull());
  it('quiet when timestamps missing', () => expect(ruleSensorFailure(ctx())).toBeNull());
});

describe('ruleApproachingLead', () => {
  it('fires with the approaching in-path objects', () => {
    const o = makeObj({ approaching: true });
    const r = ruleApproachingLead(ctx({ objects: [o, makeObj({ id: 1 })] }));
    expect(r).toMatchObject({ severity: 'caution', reason: 'hazard_ahead' });
    expect(r!.hazards).toEqual([o]);
  });
  it('quiet if not in path', () =>
    expect(ruleApproachingLead(ctx({ objects: [makeObj({ approaching: true, inPath: false })] }))).toBeNull());
  it('quiet if none approaching', () => expect(ruleApproachingLead(ctx({ objects: [makeObj()] }))).toBeNull());
});

describe('ruleSpeedVsVisibility', () => {
  it('critical when stopM > visM', () =>
    expect(ruleSpeedVsVisibility(ctx({ kmh: 80, band: 'medium' }))?.severity).toBe('critical'));
  it('caution when stopM > 0.7*visM', () =>
    expect(ruleSpeedVsVisibility(ctx({ kmh: 60, band: 'medium' }))?.severity).toBe('caution'));
  it('info when band low and neither applies', () =>
    expect(ruleSpeedVsVisibility(ctx({ kmh: 20, band: 'low' }))?.severity).toBe('info'));
  it('null when safe', () => expect(ruleSpeedVsVisibility(ctx({ kmh: 40, band: 'high' }))).toBeNull());
  it('null when speed unknown', () => expect(ruleSpeedVsVisibility(ctx({ kmh: null }))).toBeNull());
  it('higher sensitivity warns earlier', () => {
    const c = ctx({ kmh: 40, band: 'medium' }); // stop 34.3 vs 0.7*90=63 -> quiet
    expect(ruleSpeedVsVisibility(c)).toBeNull();
    const c2 = { ...c, cfg: makeCfg({ sensitivity: 2 }) }; // ratio 0.35*90=31.5 -> caution
    expect(ruleSpeedVsVisibility(c2)?.severity).toBe('caution');
  });
});

describe('ruleBendAhead', () => {
  const bend = (distanceM: number, radiusM = 100) => makeRoad({ nextBend: { distanceM, radiusM } });
  it('fires for a tight bend within warn time', () =>
    expect(ruleBendAhead(ctx({ kmh: 40, band: 'medium', road: bend(80) }))).toMatchObject({ severity: 'caution', reason: 'bend_ahead' }));
  it('quiet when far', () => expect(ruleBendAhead(ctx({ kmh: 40, band: 'medium', road: bend(200) }))).toBeNull());
  it('quiet for gentle bend', () => expect(ruleBendAhead(ctx({ kmh: 40, band: 'medium', road: bend(80, 300) }))).toBeNull());
  it('quiet when band high', () => expect(ruleBendAhead(ctx({ kmh: 40, band: 'high', road: bend(80) }))).toBeNull());
  it('quiet when road stale', () =>
    expect(ruleBendAhead(ctx({ kmh: 40, band: 'medium', road: { ...bend(80), status: 'stale' } }))).toBeNull());
  it('quiet when speed unknown', () => expect(ruleBendAhead(ctx({ kmh: null, road: bend(80) }))).toBeNull());
});
