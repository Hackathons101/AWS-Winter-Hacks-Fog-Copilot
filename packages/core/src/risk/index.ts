export { stoppingDistM, maxSafeSpeedMps } from './stoppingDistance';
export { visibleDistM } from './visibleDistance';
export {
  ruleSensorFailure, ruleApproachingLead, ruleSpeedVsVisibility, ruleBendAhead,
} from './rules';
export type { RiskCandidate, RuleCtx } from './rules';
export { DefaultRiskEngine } from './riskEngine';