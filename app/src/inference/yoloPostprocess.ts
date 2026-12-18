import { nms, unletterbox, type Candidate, type LetterboxMeta } from '@fog/core';
import { COCO_CLASSES, ROAD_PRIORITY_CLASSES } from '../config/classes';
import type { DetectionBox } from '../workers/messages';

/**
 * Parses Ultralytics YOLOv8 / YOLO11 ONNX output tensors:
 * [1, 84, N] | [1, N, 84] | [1, N, 6] (end2end NMS)
 */
export function postprocessYolo(
  data: Float32Array,
  dims: readonly number[],
  letterbox: LetterboxMeta,
  confThreshold: number,
  iouThreshold: number
): DetectionBox[] {
  const candidates: Candidate[] = [];

  if (dims.length === 3 && dims[2] === 6) {
    for (let i = 0; i < dims[1]; i++) {
      const o = i * 6;
      const score = data[o + 4];
      if (score < confThreshold) continue;
      candidates.push({
        x1: data[o], y1: data[o + 1], x2: data[o + 2], y2: data[o + 3],
        score, classId: Math.round(data[o + 5]),
      });
    }
    return toBoxes(candidates, letterbox);
  }

  const isChannelsFirst = dims.length === 3 && dims[1] <= 128 && dims[2] > dims[1];
  const numClasses = isChannelsFirst ? dims[1] - 4 : dims[2] - 4;
  const numAnchors = isChannelsFirst ? dims[2] : dims[1];

  for (let i = 0; i < numAnchors; i++) {
    let bestClass = 0;
    let bestScore = -1;
    const rowOffset = i * (4 + numClasses);

    for (let c = 0; c < numClasses; c++) {
      const s = isChannelsFirst ? data[(4 + c) * numAnchors + i] : data[rowOffset + 4 + c];
      if (s > bestScore) { bestScore = s; bestClass = c; }
    }
    if (bestScore < confThreshold) continue;

    const cx = isChannelsFirst ? data[i] : data[rowOffset];
    const cy = isChannelsFirst ? data[numAnchors + i] : data[rowOffset + 1];
    const w = isChannelsFirst ? data[2 * numAnchors + i] : data[rowOffset + 2];
    const h = isChannelsFirst ? data[3 * numAnchors + i] : data[rowOffset + 3];
    candidates.push({
      x1: cx - w * 0.5, y1: cy - h * 0.5, x2: cx + w * 0.5, y2: cy + h * 0.5,
      score: bestScore, classId: bestClass,
    });
  }

  return toBoxes(nms(candidates, iouThreshold, 40), letterbox);
}

function toBoxes(boxes: Candidate[], lb: LetterboxMeta): DetectionBox[] {
  return boxes.map((b) => {
    const label = COCO_CLASSES[b.classId] ?? `class_${b.classId}`;
    return {
      classId: b.classId, label, score: b.score,
      ...unletterbox(b, lb),
      isRoadHazard: ROAD_PRIORITY_CLASSES.has(label),
    };
  });
}