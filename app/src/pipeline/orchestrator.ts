import { MODEL_INPUT_SIZE, type ContrastSettings } from '../config/modelConfig';
import {
  loadModelWithCache,
  type LoadedModelResult,
  type ModelLoadProgress,
} from '../inference/modelCache';
import type {
  DetectionBox,
  WorkerInitRequest,
  WorkerResponse,
  WorkerTelemetry,
} from '../workers/messages';
import { FrameDispatcher } from './frameDispatcher';

export type InputSourceMode = 'camera' | 'video';

/** Read by the dispatcher on every frame, so changes apply without restarting the loop. */
export interface RuntimeSettings {
  contrast: ContrastSettings;
  confThreshold: number;
  iouThreshold: number;
  returnPreview: boolean;
}

export interface OrchestratorEvents {
  onReady(info: {
    executionProvider: string;
    prepassBackend: WorkerTelemetry['prepassBackend'];
  }): void;
  onResult(r: {
    detections: DetectionBox[];
    telemetry: WorkerTelemetry;
    previewBitmap?: ImageBitmap;
    droppedFrames: number;
  }): void;
  onError(message: string): void;
}

export interface LoadModelOptions {
  onProgress?: (p: ModelLoadProgress) => void;
  onLoaded?: (loaded: Omit<LoadedModelResult, 'buffer'>) => void;
}

export class Orchestrator {
  private worker: Worker | null = null;
  private dispatcher: FrameDispatcher | null = null;
  private stream: MediaStream | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private video: HTMLVideoElement | null = null;
  private ready = false;

  constructor(
    private readonly events: OrchestratorEvents,
    private readonly getSettings: () => RuntimeSettings
  ) {}

  public isReady(): boolean {
    return this.ready;
  }

  /** Spawns the worker, loads weights (cache first), then initialises ONNX in the worker. */
  public async loadModel(url: string, opts: LoadModelOptions = {}): Promise<void> {
    this.ready = false;
    this.worker?.terminate();
    const worker = new Worker(
      new URL('../workers/detection.worker.ts', import.meta.url),
      { type: 'module' }
    );
    this.worker = worker;

    const loaded = await loadModelWithCache(url, opts.onProgress);
    opts.onLoaded?.({
      source: loaded.source,
      byteLength: loaded.byteLength,
      loadMs: loaded.loadMs,
    });

    await new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.type === 'READY') {
          this.ready = true;
          this.events.onReady({
            executionProvider: msg.executionProvider,
            prepassBackend: msg.prepassBackend,
          });
          resolve();
        } else if (msg.type === 'RESULT') {
          this.dispatcher?.markWorkerIdle();
          this.events.onResult({
            detections: msg.detections,
            telemetry: msg.telemetry,
            previewBitmap: msg.previewBitmap,
            droppedFrames: this.dispatcher?.getDroppedFrames() ?? 0,
          });
        } else if (msg.type === 'ERROR') {
          this.dispatcher?.markWorkerIdle();
          this.events.onError(msg.message);
          reject(new Error(msg.message));
        }
      };

      worker.onerror = (err) => {
        const message = err.message || 'Worker crashed';
        this.events.onError(message);
        reject(new Error(message));
      };

      const initMsg: WorkerInitRequest = {
        type: 'INIT',
        modelBuffer: loaded.buffer,
        inputSize: MODEL_INPUT_SIZE,
        origin: window.location.origin,
        crossOriginIsolated: window.crossOriginIsolated,
      };
      worker.postMessage(initMsg, [loaded.buffer]);
    });
  }

  /** Opens the camera or video file and starts the latest-frame dispatcher. */
  public async start(
    video: HTMLVideoElement,
    mode: InputSourceMode,
    videoFileUrl: string | null
  ): Promise<void> {
    if (!this.ready || !this.worker) {
      throw new Error('Model is not loaded yet.');
    }
    this.video = video;

    if (mode === 'camera') {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, min: 15 },
        },
      });
      this.stream = stream;
      video.removeAttribute('src');
      video.load();
      video.srcObject = stream;
      await video.play();
    } else {
      if (!videoFileUrl) {
        throw new Error('Please select a foggy dashcam MP4/WebM video file first.');
      }
      video.srcObject = null;
      video.src = videoFileUrl;
      video.loop = true;
      video.muted = true;
      await video.play();
    }

    if ('wakeLock' in navigator) {
      this.wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    }

    this.dispatcher = new FrameDispatcher({
      video,
      worker: this.worker,
      getContrast: () => this.getSettings().contrast,
      getThresholds: () => {
        const s = this.getSettings();
        return { conf: s.confThreshold, iou: s.iouThreshold };
      },
      getReturnPreview: () => this.getSettings().returnPreview,
    });
    this.dispatcher.start();
  }

  public stop(): void {
    this.dispatcher?.stop();
    this.dispatcher = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.wakeLock) {
      void this.wakeLock.release().catch(() => undefined);
      this.wakeLock = null;
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
    }
  }

  /** Stops everything and kills the worker. The instance can still load a model again. */
  public dispose(): void {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
  }
}