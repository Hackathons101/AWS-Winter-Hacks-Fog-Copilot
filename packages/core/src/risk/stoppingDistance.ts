/** v*tr + v^2/(2a) */
export function stoppingDistM(vMps: number, reactionS: number, decel: number): number {
  return vMps * reactionS + (vMps * vMps) / (2 * decel);
}

/** Inverse of stoppingDistM: the largest speed whose stopping distance <= visibleM. */
export function maxSafeSpeedMps(visibleM: number, reactionS: number, decel: number): number {
  if (visibleM <= 0) return 0;
  const k = decel * reactionS;
  return Math.max(0, -k + Math.sqrt(k * k + 2 * decel * visibleM));
}