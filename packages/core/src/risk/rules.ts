import type {
  Severity, RiskAssessment, TrackedObject, VisibilityResult,
  VehicleState, RoadContext, Config, Ms,
} from '@fog/contracts';

export interface RiskCandidate {
  severity: Severity;
  reason: RiskAssessment['reason'];
  hazards: TrackedObject[];
  suggestedSpeedKmh?: number;
}

export interface RuleCtx {
  objects: TrackedObject[];
  vis: VisibilityResult;
  vehicle: VehicleState;
  road: RoadContext;
  cfg: Config;
  now?: Ms;
  lastDetectionT?: Ms;
  vMps: number | null;
  stopM: number | null;
  visM: number;
}

export function ruleSensorFailure(c: RuleCtx): RiskCandidate | null {
  if (c.now == null || c.lastDetectionT == null) return null;
  if (c.now - c.lastDetectionT > 1000) {
    return { severity: 'critical', reason: 'sensor_failure', hazards: [] };
  }
  return null;
}

export function ruleApproachingLead(c: RuleCtx): RiskCandidate | null {
  const hazards = c.objects.filter((o) => o.approaching && o.inPath);
  if (hazards.length === 0) return null;
  return { severity: 'caution', reason: 'hazard_ahead', hazards };
}

export function ruleSpeedVsVisibility(c: RuleCtx): RiskCandidate | null {
  if (c.vMps == null || c.stopM == null) return null;
  const sens = c.cfg.sensitivity > 0 ? c.cfg.sensitivity : 1;
  const cautionRatio = c.cfg.thresholds.cautionRatio / sens;
  if (c.stopM > c.visM) return { severity: 'critical', reason: 'speed_vs_visibility', hazards: [] };
  if (c.stopM > cautionRatio * c.visM) return { severity: 'caution', reason: 'speed_vs_visibility', hazards: [] };
  if (c.vis.band === 'low') return { severity: 'info', reason: 'speed_vs_visibility', hazards: [] };
  return null;
}

export function ruleBendAhead(c: RuleCtx): RiskCandidate | null {
  if (c.vMps == null || c.vMps <= 0) return null;
  if (c.road.status !== 'ok' || !c.road.nextBend) return null;
  if (c.vis.band === 'high') return null;
  const { radiusM, distanceM } = c.road.nextBend;
  if (radiusM < c.cfg.thresholds.bendRadiusM && distanceM / c.vMps <= c.cfg.thresholds.bendWarnS) {
    return { severity: 'caution', reason: 'bend_ahead', hazards: [] };
  }
  return null;
}