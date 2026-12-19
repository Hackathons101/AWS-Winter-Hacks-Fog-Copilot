import { MODEL_INPUT_SIZE, type ContrastSettings } from '../config/modelConfig';
import type { Detection, VisibilityResult } from '@fog/contracts';
import {
  loadModelWithCache,
  type LoadedModelResult,
  type ModelLoadProgress,
} from '../inference/modelCache';
import { toDetections } from '../inference/detectionAdapter';
import type {
  DetectionWorkerResponse,
  VisibilityWorkerResponse,
  WorkerInitRequest,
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
  onDetectionResult(result: {
    detections: Detection[];
    telemetry: WorkerTelemetry;
    previewBitmap?: ImageBitmap;
    droppedFrames: number;
  }): void;
  onVisibilityResult(result: VisibilityResult): void;
  onError(message: string): void;
}

export interface LoadModelOptions {
  onProgress?: (p: ModelLoadProgress) => void;
  onLoaded?: (loaded: Omit<LoadedModelResult, 'buffer'>) => void;
}

export class Orchestrator {
  private detectionWorker: Worker | null = null;
  private visibilityWorker: Worker | null = null;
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

  private registerWorkerListeners(
    detectionWorker: Worker,
    visibilityWorker: Worker
  ): void {

    // Detection worker listeners
    detectionWorker.onmessage = (
      event: MessageEvent<DetectionWorkerResponse>
    ) => {
      if (this.detectionWorker !== detectionWorker) return;

      const msg = event.data;

      if (msg.type === 'RESULT') {
        this.dispatcher?.markDetectionWorkerIdle();

        this.events.onDetectionResult({
          detections: toDetections(msg.detections),
          telemetry: msg.telemetry,
          previewBitmap: msg.previewBitmap,
          droppedFrames: this.dispatcher?.getDroppedFrames() ?? 0,
        });
      } else if (msg.type === 'ERROR') {
        this.dispatcher?.markDetectionWorkerIdle();
        this.events.onError(msg.message);
      }
    };

    detectionWorker.onerror = (err) => {
      if (this.detectionWorker !== detectionWorker) return;

      this.dispatcher?.markDetectionWorkerIdle();
      this.events.onError(err.message || 'Detection worker crashed');
    };

    // Visibility worker listeners
    visibilityWorker.onmessage = (
      event: MessageEvent<VisibilityWorkerResponse>
    ) => {
      if (this.visibilityWorker !== visibilityWorker) return;

      const msg = event.data;

      this.dispatcher?.markVisibilityWorkerIdle();

      if (msg.type === 'VISIBILITY_RESULT') {
        this.events.onVisibilityResult(msg.result);
      } else {
        this.events.onError(`Visibility worker: ${msg.message}`);
      }
    };

    visibilityWorker.onerror = (err) => {
      if (this.visibilityWorker !== visibilityWorker) return;

      this.dispatcher?.markVisibilityWorkerIdle();
      this.events.onError(err.message || 'Visibility worker crashed');
    };
  }

  private initializeDetectionWorker(
    worker: Worker,
    initMsg: WorkerInitRequest
  ): Promise<void> {

    return new Promise<void>((resolve, reject) => {

      const handleInitMessage = (
        event: MessageEvent<DetectionWorkerResponse>
      ) => {
        if (this.detectionWorker !== worker) {
          worker.removeEventListener('message', handleInitMessage);
          reject(new Error('Detection worker was replaced'));
          return;
        }

        const msg = event.data;

        if (msg.type === 'READY') {
          this.ready = true;

          this.events.onReady({
            executionProvider: msg.executionProvider,
            prepassBackend: msg.prepassBackend,
          });

          worker.removeEventListener('message', handleInitMessage);
          resolve();

        } else if (msg.type === 'ERROR') {
          worker.removeEventListener('message', handleInitMessage);
          reject(new Error(msg.message));
        }
      };

      worker.addEventListener('message', handleInitMessage);

      worker.postMessage(initMsg, [initMsg.modelBuffer]);
    });
  }

  /** Spawns both workers, then loads and initialises the detection model. */
  public async loadWorkerAndModel(
    url: string,
    opts: LoadModelOptions = {}
  ): Promise<void> {
    this.ready = false;

    // Stop existing workers and dispatcher
    this.dispatcher?.stop();
    this.dispatcher = null;

    this.detectionWorker?.terminate();
    this.visibilityWorker?.terminate();

    // Create new workers
    const detectionWorker = new Worker(
      new URL('../workers/detection.worker.ts', import.meta.url),
      { type: 'module' }
    );

    const visibilityWorker = new Worker(
      new URL('../workers/visibility.worker.ts', import.meta.url),
      { type: 'module' }
    );

    this.detectionWorker = detectionWorker;
    this.visibilityWorker = visibilityWorker;

    // Register persistent listeners
    this.registerWorkerListeners(detectionWorker, visibilityWorker);

    // Load model
    const loaded = await loadModelWithCache(url, opts.onProgress);

    opts.onLoaded?.({
      source: loaded.source,
      byteLength: loaded.byteLength,
      loadMs: loaded.loadMs,
    });

    // Initialise detection worker and wait until READY
    await this.initializeDetectionWorker(detectionWorker, {
      type: 'INIT',
      modelBuffer: loaded.buffer,
      inputSize: MODEL_INPUT_SIZE,
      origin: window.location.origin,
      crossOriginIsolated: window.crossOriginIsolated,
    });
  }

  /** Opens the camera or video file and starts the latest-frame dispatcher. */
  public async start(
    video: HTMLVideoElement,
    mode: InputSourceMode,
    videoFileUrl: string | null
  ): Promise<void> {
    if (!this.ready || !this.detectionWorker || !this.visibilityWorker) {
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
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
        console.info('Screen wake lock acquired.');
      } catch (error) {
        this.wakeLock = null;
        console.warn('Screen wake lock request failed:', error);
      }
    } else {
      console.warn('Screen Wake Lock API is not supported by this browser.');
    }

    if (!this.dispatcher) {
      this.dispatcher = new FrameDispatcher({
        video,
        detectionWorker: this.detectionWorker,
        visibilityWorker: this.visibilityWorker,
        onError: this.events.onError,
        getContrast: () => this.getSettings().contrast,
        getThresholds: () => {
          const s = this.getSettings();
          return { conf: s.confThreshold, iou: s.iouThreshold };
        },
        getReturnPreview: () => this.getSettings().returnPreview,
      });
    }
    this.dispatcher.start();
  }

  public stop(): void {
    this.dispatcher?.stop();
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
    this.dispatcher = null;
    this.detectionWorker?.terminate();
    this.detectionWorker = null;
    this.visibilityWorker?.terminate();
    this.visibilityWorker = null;
    this.ready = false;
  }
}