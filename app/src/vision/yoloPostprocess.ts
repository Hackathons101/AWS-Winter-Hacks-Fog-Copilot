import { COCO_CLASSES, ROAD_PRIORITY_CLASSES } from '../config/modelConfig';
import type { DetectionBox } from '../types/messages';
import type { LetterboxMeta } from './webglPreprocess';

interface RawCandidate {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
  classId: number;
}

function iou(a: RawCandidate, b: RawCandidate): number {
  const xx1 = Math.max(a.x1, b.x1);
  const yy1 = Math.max(a.y1, b.y1);
  const xx2 = Math.min(a.x2, b.x2);
  const yy2 = Math.min(a.y2, b.y2);
  const w = Math.max(0, xx2 - xx1);
  const h = Math.max(0, yy2 - yy1);
  const inter = w * h;
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1);
  return inter / Math.max(areaA + areaB - inter, 1e-6);
}

/**
 * Parses Ultralytics YOLOv8 / YOLO11 ONNX output tensors:
 * - [1, 84, N] (standard export)
 * - [1, N, 84] (transposed export)
 * - [1, N, 6]  (end2end NMS export)
 */
export function postprocessYolo(
  data: Float32Array,
  dims: readonly number[],
  letterbox: LetterboxMeta,
  confThreshold: number,
  iouThreshold: number
): DetectionBox[] {
  const candidates: RawCandidate[] = [];

  if (dims.length === 3 && dims[2] === 6) {
    // End-to-end NMS output: [1, maxDet, 6] => [x1, y1, x2, y2, score, classId]
    const rows = dims[1];
    for (let i = 0; i < rows; i++) {
      const offset = i * 6;
      const score = data[offset + 4];
      if (score < confThreshold) continue;
      candidates.push({
        x1: data[offset],
        y1: data[offset + 1],
        x2: data[offset + 2],
        y2: data[offset + 3],
        score,
        classId: Math.round(data[offset + 5]),
      });
    }
    return mapToNormalizedBoxes(candidates, letterbox);
  }

  const isChannelsFirst = dims.length === 3 && dims[1] <= 128 && dims[2] > dims[1];
  const numClasses = isChannelsFirst ? dims[1] - 4 : dims[2] - 4;
  const numAnchors = isChannelsFirst ? dims[2] : dims[1];

  for (let i = 0; i < numAnchors; i++) {
    let bestClass = 0;
    let bestScore = -1;

    if (isChannelsFirst) {
      for (let c = 0; c < numClasses; c++) {
        const s = data[(4 + c) * numAnchors + i];
        if (s > bestScore) {
          bestScore = s;
          bestClass = c;
        }
      }
      if (bestScore < confThreshold) continue;

      const cx = data[i];
      const cy = data[numAnchors + i];
      const w = data[2 * numAnchors + i];
      const h = data[3 * numAnchors + i];
      candidates.push({
        x1: cx - w * 0.5,
        y1: cy - h * 0.5,
        x2: cx + w * 0.5,
        y2: cy + h * 0.5,
        score: bestScore,
        classId: bestClass,
      });
    } else {
      const rowOffset = i * (4 + numClasses);
      for (let c = 0; c < numClasses; c++) {
        const s = data[rowOffset + 4 + c];
        if (s > bestScore) {
          bestScore = s;
          bestClass = c;
        }
      }
      if (bestScore < confThreshold) continue;

      const cx = data[rowOffset];
      const cy = data[rowOffset + 1];
      const w = data[rowOffset + 2];
      const h = data[rowOffset + 3];
      candidates.push({
        x1: cx - w * 0.5,
        y1: cy - h * 0.5,
        x2: cx + w * 0.5,
        y2: cy + h * 0.5,
        score: bestScore,
        classId: bestClass,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const selected: RawCandidate[] = [];
  for (const cand of candidates) {
    let suppressed = false;
    for (const kept of selected) {
      if (kept.classId === cand.classId && iou(kept, cand) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      selected.push(cand);
      if (selected.length >= 40) break;
    }
  }

  return mapToNormalizedBoxes(selected, letterbox);
}

function mapToNormalizedBoxes(
  boxes: RawCandidate[],
  lb: LetterboxMeta
): DetectionBox[] {
  const { scale, padX, padY, srcWidth, srcHeight } = lb;

  return boxes.map((b) => {
    const ox1 = Math.max(0, (b.x1 - padX) / scale);
    const oy1 = Math.max(0, (b.y1 - padY) / scale);
    const ox2 = Math.min(srcWidth, (b.x2 - padX) / scale);
    const oy2 = Math.min(srcHeight, (b.y2 - padY) / scale);

    const x = ox1 / srcWidth;
    const y = oy1 / srcHeight;
    const width = Math.max(0, (ox2 - ox1) / srcWidth);
    const height = Math.max(0, (oy2 - oy1) / srcHeight);
    const label = COCO_CLASSES[b.classId] ?? `class_${b.classId}`;

    return {
      classId: b.classId,
      label,
      score: b.score,
      x,
      y,
      width,
      height,
      isRoadHazard: ROAD_PRIORITY_CLASSES.has(label),
    };
  });
}
