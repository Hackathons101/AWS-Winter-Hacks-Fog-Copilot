export interface Candidate {
  x1: number; y1: number; x2: number; y2: number; score: number; classId: number;
}

export function iou(a: Candidate, b: Candidate): number {
  const xx1 = Math.max(a.x1, b.x1);
  const yy1 = Math.max(a.y1, b.y1);
  const xx2 = Math.min(a.x2, b.x2);
  const yy2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, xx2 - xx1) * Math.max(0, yy2 - yy1);
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1);
  return inter / Math.max(areaA + areaB - inter, 1e-6);
}

/** Class-aware greedy NMS. Input order is not mutated. */
export function nms(candidates: Candidate[], iouThreshold: number, maxKeep = 40): Candidate[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const selected: Candidate[] = [];
  for (const cand of sorted) {
    const suppressed = selected.some(
      (k) => k.classId === cand.classId && iou(k, cand) > iouThreshold
    );
    if (!suppressed) {
      selected.push(cand);
      if (selected.length >= maxKeep) break;
    }
  }
  return selected;
}