import type { Ms } from './frame';
import type { Severity, RiskAssessment } from './risk';
export interface Alert { id: string; severity: Severity; messageKey: string; params: Record<string, number | string>; t: Ms; ttlMs: number }
export interface AlertArbiter { push(r: RiskAssessment): Alert | null; reset?(): void }
export interface AudioEngine { unlock(): Promise<void>; play(a: Alert): void; stopAll(): void }