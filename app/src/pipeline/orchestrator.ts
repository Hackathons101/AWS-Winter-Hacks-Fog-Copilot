import { MODEL_INPUT_SIZE, type ContrastSettings } from '../config/modelConfig';
import type { GpsSource, RoadContext, VehicleState } from '@fog/contracts';
import {
  loadModelWithCache,
  type LoadedModelResult,
  type ModelLoadProgress,
} from '../inference/modelCache';
import { CameraSource, type InputSourceMode } from '../inputs/cameraSource';
import { BrowserGpsSource } from '../inputs/gpsSource';
import type { LoadedRoute } from '../inputs/roadPresets';
import {
  VirtualDriveSource,
  type VirtualMotionSnapshot,
} from '../inputs/virtualDriveSource';
import type {
  DetectionBox,
  WorkerInitRequest,
  WorkerResponse,
  WorkerTelemetry,
} from '../workers/messages';
import { FrameDispatcher } from './frameDispatcher';
import { DEFAULT_ROAD_API_URL } from '../config/store';
import { AwsRoadContextProvider } from '../inputs/roadContextProvider';

export type { InputSourceMode };
export type GpsMode = 'gps' | 'virtual' | 'off';

/** Read by the dispatcher on every frame, so changes apply without restarting the loop. */
export interface RuntimeSettings {
  contrast: ContrastSettings;
  confThreshold: number;
  iouThreshold: number;
  returnPreview: boolean;
  roadContextEnabled: boolean;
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
  onVehicleState?(state: VehicleState): void;
  onError(message: string): void;
  onRoadContext?(context: RoadContext): void;
}

export interface LoadModelOptions {
  onProgress?: (p: ModelLoadProgress) => void;
  onLoaded?: (loaded: Omit<LoadedModelResult, 'buffer'>) => void;
}

export class Orchestrator {
  private worker: Worker | null = null;
  private dispatcher: FrameDispatcher | null = null;
  private readonly cameraSource = new CameraSource();
  private gpsSource: GpsSource | null = null;
  private virtualSource: VirtualDriveSource | null = null;
  private latestVehicle: VehicleState | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private ready = false;

  constructor(
    private readonly events: OrchestratorEvents,
    private readonly getSettings: () => RuntimeSettings
  ) {}

  public isReady(): boolean {
    return this.ready;
  }

  public getVehicleState(): VehicleState | null {
    return this.latestVehicle;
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

  /** Opens camera/video, starts optional live GPS, and starts frame dispatch. */
  public async start(
    video: HTMLVideoElement,
    mode: InputSourceMode,
    videoFileUrl: string | null,
    gpsMode: GpsMode = 'gps'
  ): Promise<void> {
    if (!this.ready || !this.worker) {
      throw new Error('Model is not loaded yet.');
    }

    await this.cameraSource.start(video, mode, videoFileUrl);

    if ('wakeLock' in navigator) {
      this.wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    }

    if (gpsMode === 'gps') {
      const source: GpsSource = new BrowserGpsSource((msg) =>
        this.events.onError(msg)
      );
      this.gpsSource = source;
      try {
        await source.start((state) => {
          this.latestVehicle = state;
          this.events.onVehicleState?.(state);
          if (this.getSettings().roadContextEnabled) {
            void this.roadProvider.get(state).then((ctx) => {
              if (this.gpsSource === source) {
                this.latestRoad = ctx;
                this.events.onRoadContext?.(ctx);
              }
            });
          }
        });
      } catch (err) {
        // Non-fatal: keep vision pipeline running even if GPS is unavailable.
        this.events.onError(err instanceof Error ? err.message : String(err));
      }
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

  /**
   * Starts continuous virtual driving along a fetched OpenStreetMap route,
   * optionally running camera/video + YOLO object detection in parallel side by side.
   */
  public async startVirtual(
    route: LoadedRoute,
    speedKmh: number,
    onMotion?: (snap: VirtualMotionSnapshot) => void,
    videoOptions?: {
      video: HTMLVideoElement;
      mode: InputSourceMode;
      videoFileUrl: string | null;
    }
  ): Promise<void> {
    this.stop();

    if ('wakeLock' in navigator) {
      this.wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    }

    const source = new VirtualDriveSource(route, speedKmh, onMotion);
    this.virtualSource = source;
    this.gpsSource = source;
    await source.start((state) => {
      this.latestVehicle = state;
      this.events.onVehicleState?.(state);
      if (this.getSettings().roadContextEnabled) {
        void this.roadProvider.get(state).then((ctx) => {
          if (this.gpsSource === source) {
            this.latestRoad = ctx;
            this.events.onRoadContext?.(ctx);
          }
        });
      }
    });

    // Run video + YOLO detection side by side (non-fatal if video/model isn't ready)
    if (videoOptions) {
      try {
        await this.cameraSource.start(
          videoOptions.video,
          videoOptions.mode,
          videoOptions.videoFileUrl
        );
        if (this.ready && this.worker) {
          this.dispatcher = new FrameDispatcher({
            video: videoOptions.video,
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
      } catch (err) {
        this.events.onError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  public setVirtualSpeedKmh(kmh: number): void {
    this.virtualSource?.setSpeedKmh(kmh);
  }
  private readonly roadProvider = new AwsRoadContextProvider(DEFAULT_ROAD_API_URL);
  private latestRoad: RoadContext | null = null;
  public getRoadContext(): RoadContext | null {
    return this.latestRoad;
  }

  public stop(): void {
    this.dispatcher?.stop();
    this.dispatcher = null;
    this.gpsSource?.stop();
    this.gpsSource = null;
    this.virtualSource = null;
    this.latestVehicle = null;
    this.cameraSource.stop();
    this.roadProvider.reset();
    this.latestRoad = null;
    if (this.wakeLock) {
      void this.wakeLock.release().catch(() => undefined);
      this.wakeLock = null;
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