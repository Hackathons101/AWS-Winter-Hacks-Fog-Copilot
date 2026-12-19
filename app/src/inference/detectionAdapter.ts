import type { Cls, Detection } from '@fog/contracts';
import type { DetectionBox } from '../workers/messages';

const COCO_TO_CLS: Record<string, Cls> = {
  car: 'car', truck: 'truck', bus: 'bus',
  motorcycle: 'two_wheeler', bicycle: 'two_wheeler',
  person: 'person',
  dog: 'animal', cow: 'animal', horse: 'animal', sheep: 'animal',
};

export function toDetections(boxes: DetectionBox[]): Detection[] {
  const out: Detection[] = [];
  for (const b of boxes) {
    const cls = COCO_TO_CLS[b.label];
    if (cls) {
      out.push({
        cls,
        box: [b.x, b.y, b.width, b.height],
        conf: b.score,
        isRoadHazard: b.isRoadHazard,
      });
    }
  }
  return out;
}