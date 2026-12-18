export const MODEL_INPUT_SIZE = 320;

export const MODEL_CACHE_NAME = 'fog-copilot-models-v1';

/**
 * Set VITE_MODEL_URL in .env.local or AWS Amplify environment variables
 * to point to your AWS S3 / CloudFront ONNX model object, e.g.:
 *   https://fog-copilot-bucket1.s3.ap-south-1.amazonaws.com/models/yolo11n_320.onnx
 * Falls back to local /models/yolo11n_320.onnx for offline/local verification.
 */
export const AWS_S3_MODEL_URL =
  'https://fog-copilot-bucket1.s3.ap-south-1.amazonaws.com/models/yolo11n_320.onnx';

export const DEFAULT_MODEL_URL =
  import.meta.env.VITE_MODEL_URL?.trim() || AWS_S3_MODEL_URL;

export interface ContrastSettings {
  /** Multiplicative contrast around 0.5 midpoint (1.0 = neutral, 1.4-2.2 = fog cut) */
  contrast: number;
  /** Gamma exponent (<1.0 lifts shadows, >1.0 deepens washed-out fog midtones) */
  gamma: number;
  /** Lower intensity clip [0.0..0.4] to remove uniform white fog veil */
  blackPoint: number;
  /** Upper intensity clip [0.6..1.0] */
  whitePoint: number;
  /** Enable/disable the WebGL stretch (useful for A/B comparison in testing) */
  enabled: boolean;
}

export const DEFAULT_CONTRAST_SETTINGS: ContrastSettings = {
  contrast: 1.55,
  gamma: 1.15,
  blackPoint: 0.08,
  whitePoint: 0.94,
  enabled: true,
};

/**
 * Standard 80 COCO labels; driving-relevant classes are highlighted in HUD.
 */
export const COCO_CLASSES: readonly string[] = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck',
  'boat', 'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench',
  'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra',
  'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee',
  'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove',
  'skateboard', 'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup',
  'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch',
  'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier',
  'toothbrush',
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
