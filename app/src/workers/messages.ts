import type { ContrastSettings } from '../config/modelConfig';
import type { FrameMeta, VisibilityResult } from '@fog/contracts';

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

export interface WorkerRequestBase {
  type: string;
}

export interface WorkerResponseBase {
  type: string;
}

export interface FrameWorkerRequestBase extends WorkerRequestBase {
  bitmap: ImageBitmap;
  meta: FrameMeta;
}

export interface WorkerInitRequest extends WorkerRequestBase {
  type: 'INIT';
  modelBuffer: ArrayBuffer;
  inputSize: number;
  origin: string;
  crossOriginIsolated: boolean;
}

export interface WorkerDetectRequest extends FrameWorkerRequestBase {
  type: 'DETECT';
  contrast: ContrastSettings;
  confThreshold: number;
  iouThreshold: number;
  returnPreview: boolean;
}

export type DetectionWorkerRequest = WorkerInitRequest | WorkerDetectRequest;

export interface WorkerReadyResponse extends WorkerResponseBase {
  type: 'READY';
  executionProvider: string;
  prepassBackend: 'webgl2' | 'cpu-fallback';
  initMs: number;
}

export interface WorkerResultResponse extends WorkerResponseBase {
  type: 'RESULT';
  frameId: number;
  detections: DetectionBox[];
  telemetry: WorkerTelemetry;
  /** Optional contrast-stretched preview bitmap to inspect what YOLO sees */
  previewBitmap?: ImageBitmap;
}

export interface WorkerErrorResponse extends WorkerResponseBase {
  type: 'ERROR';
  message: string;
}

export type DetectionWorkerResponse =
  | WorkerReadyResponse
  | WorkerResultResponse
  | WorkerErrorResponse;

export interface VisibilityEstimateRequest extends FrameWorkerRequestBase {
  type: 'ESTIMATE_VISIBILITY';
}

export interface VisibilityResetRequest extends WorkerRequestBase {
  type: 'RESET_VISIBILITY';
}

export type VisibilityWorkerRequest =
  | VisibilityEstimateRequest
  | VisibilityResetRequest;

export interface VisibilityWorkerResultResponse extends WorkerResponseBase {
  type: 'VISIBILITY_RESULT';
  result: VisibilityResult;
  /** Optional debug payload for live threshold calibration. */
  debug?: {
    fogScore: number;
    rawBand: VisibilityResult['band'];
    features: Record<string, number>;
  };
}

export interface VisibilityWorkerErrorResponse extends WorkerResponseBase {
  type: 'VISIBILITY_ERROR';
  frameId: number;
  message: string;
}

export type VisibilityWorkerResponse =
  | VisibilityWorkerResultResponse
  | VisibilityWorkerErrorResponse;
