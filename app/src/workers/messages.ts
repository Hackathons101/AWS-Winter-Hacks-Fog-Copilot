import type { ContrastSettings } from '../config/modelConfig';

export interface DetectionBox {
  classId: number;
  label: string;
  score: number;
  /** Normalized coordinates [0..1] relative to the original video frame */
  x: number;
  y: number;
  width: number;
  height: number;
  isRoadHazard: boolean;
}

export interface WorkerTelemetry {
  prepassMs: number;
  inferMs: number;
  postprocessMs: number;
  totalMs: number;
  fps: number;
  executionProvider: string;
  prepassBackend: 'webgl2' | 'cpu-fallback';
}

export type WorkerInitRequest = {
  type: 'INIT';
  modelBuffer: ArrayBuffer;
  inputSize: number;
  origin: string;
  crossOriginIsolated: boolean;
};

export type WorkerDetectRequest = {
  type: 'DETECT';
  frameId: number;
  bitmap: ImageBitmap;
  contrast: ContrastSettings;
  confThreshold: number;
  iouThreshold: number;
  returnPreview: boolean;
};

export type WorkerRequest = WorkerInitRequest | WorkerDetectRequest;

export type WorkerReadyResponse = {
  type: 'READY';
  executionProvider: string;
  prepassBackend: 'webgl2' | 'cpu-fallback';
  initMs: number;
};

export type WorkerResultResponse = {
  type: 'RESULT';
  frameId: number;
  detections: DetectionBox[];
  telemetry: WorkerTelemetry;
  /** Optional contrast-stretched preview bitmap to inspect what YOLO sees */
  previewBitmap?: ImageBitmap;
};

export type WorkerErrorResponse = {
  type: 'ERROR';
  message: string;
};

export type WorkerResponse =
  | WorkerReadyResponse
  | WorkerResultResponse
  | WorkerErrorResponse;
