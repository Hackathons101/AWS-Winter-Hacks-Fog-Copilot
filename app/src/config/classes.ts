
/**
 * Fine-tuned YOLO11n (best.pt) class labels in exact index order (nc = 5).
 */
export const COCO_CLASSES: readonly string[] = [
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
];

export const ROAD_PRIORITY_CLASSES = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'train',
  'truck',
  'traffic light',
  'stop sign',
  'dog',
  'cow',
]);