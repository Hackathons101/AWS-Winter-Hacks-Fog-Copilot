import type { RiskEngine, RiskAssessment, Severity, VisibilityResult } from '@fog/contracts';
import { stoppingDistM, maxSafeSpeedMps } from './stoppingDistance';
import { visibleDistM } from './visibleDistance';
import {
  ruleSensorFailure, ruleApproachingLead, ruleSpeedVsVisibility, ruleBendAhead,
  type RiskCandidate, type RuleCtx,
} from './rules';

const RANK: Record<Severity, number> = { none: 0, info: 1, caution: 2, critical: 3 };
const STALE_SPEED_MS = 3000;

export class DefaultRiskEngine implements RiskEngine {
  currentVisibility: VisibilityResult | null = null;

  assess(i: Parameters<RiskEngine['assess']>[0]): RiskAssessment {
    const { objects, vis, vehicle, road, cfg, now, lastDetectionTime } = i;
    const th = cfg.thresholds;

    const vMps = vehicle.speedMps == null || now - vehicle.t > STALE_SPEED_MS ? null : vehicle.speedMps;
    const stopM = vMps == null ? null : stoppingDistM(vMps, th.reactionTimeS, th.decelMps2);
    const visM = visibleDistM(vis.band, th);

    const ctx: RuleCtx = { objects, vis, vehicle, road, cfg, now, lastDetectionT: lastDetectionTime, vMps, stopM, visM };
    console.log('[Road]', 'status:', road.status, 'nextBend:', road.nextBend ? `next bend: ${road.nextBend.radiusM}m radius, ${road.nextBend.distanceM}m away` : 'no bend', 'time:', road.t);
    // Tie-break order: sensor failure, approaching lead, speed vs visibility, bend.
    const speed = ruleSpeedVsVisibility(ctx);
    const candidates: (RiskCandidate | null)[] = [
      ruleSensorFailure(ctx),
      ruleApproachingLead(ctx),
      speed,
      ruleBendAhead(ctx),
    ];

    let best: RiskCandidate | null = null;
    for (const c of candidates) {
      if (c && (!best || RANK[c.severity] > RANK[best.severity])) best = c;
    }

    // Check for visibility change. Send the low visibility alert only if the visibility has changed since the last assessment.
    if (best?.reason === 'speed_vs_visibility' && best.severity === 'info') {
      if (!this.currentVisibility || this.currentVisibility.band === vis.band) {
        best = null;
      }
    }
    // console.log('[RiskEngine] best:', best, 'vis:', vis.band, 'prevVis:', this.currentVisibility?.band);
    const out: RiskAssessment = {
      t: now,
      severity: best?.severity ?? 'none',
      reason: best?.reason ?? 'nominal',
      stoppingDistM: stopM ?? 0,
      visibleDistM: visM,
      hazards: best?.hazards ?? [],
    };

    if (speed && (speed.severity === 'caution' || speed.severity === 'critical')) {
      out.suggestedSpeedKmh = maxSafeSpeedMps(visM, th.reactionTimeS, th.decelMps2) * 3.6;
    }

    this.currentVisibility = vis;
    return out;
  }
}