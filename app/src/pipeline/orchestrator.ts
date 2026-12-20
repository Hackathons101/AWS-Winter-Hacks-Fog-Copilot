import { MODEL_INPUT_SIZE, type ContrastSettings } from '../config/modelConfig';
import type { 
  Detection, 
  VisibilityResult, 
  GpsSource, 
  RoadContext, 
  VehicleState 
} from '@fog/contracts';
import {
  loadModelWithCache,
  type LoadedModelResult,
  type ModelLoadProgress,
} from '../inference/modelCache';
import { toDetections } from '../inference/detectionAdapter';
import { CameraSource, type InputSourceMode } from '../inputs/cameraSource';
import { BrowserGpsSource } from '../inputs/gpsSource';
import { findNextBendAlongRoute, type LoadedRoute } from '../inputs/roadPresets';
import {
  VirtualDriveSource,
  type VirtualMotionSnapshot,
} from '../inputs/virtualDriveSource';
import type {
  DetectionWorkerResponse,
  VisibilityWorkerResponse,
  WorkerInitRequest,
  WorkerTelemetry,
} from '../workers/messages';
import { FrameDispatcher } from './frameDispatcher';
import { DEFAULT_ROAD_API_URL } from '../config/store';
import { AwsRoadContextProvider } from '../inputs/roadContextProvider';
import type { Alert, AudioEngine, RiskEngine, Severity, Tracker } from '@fog/contracts';
import { LiteTracker, DefaultRiskEngine, type ActiveAlertArbiter } from '@fog/core';
import { DEFAULT_RISK_CONFIG } from '../config/riskConfig';

export type { InputSourceMode };
export type GpsMode = 'gps' | 'virtual' | 'off';

const RISK_TICK_MS = 100; // 10 Hz
const ALERT_RANK: Record<Severity, number> = { none: 0, info: 1, caution: 2, critical: 3 };
/** Used only if audio.play() does not return a promise, so the clip's end is unknown. */
const FALLBACK_CLIP_MS = 2500;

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
  onDetectionResult(result: {
    detections: Detection[];
    telemetry: WorkerTelemetry;
    previewBitmap?: ImageBitmap;
    droppedFrames: number;
  }): void;
  onVisibilityResult(result: VisibilityResult): void;
  onVehicleState?(state: VehicleState): void;
  onError(message: string): void;
  onRoadContext?(context: RoadContext): void;
  /** Fired whenever the set of on-screen alerts changes (new alert, expiry, popped by a higher rank, stop). */
  onAlerts?(alerts: Alert[]): void;
}

export interface LoadModelOptions {
  onProgress?: (p: ModelLoadProgress) => void;
  onLoaded?: (loaded: Omit<LoadedModelResult, 'buffer'>) => void;
}

export class Orchestrator {
  private detectionWorker: Worker | null = null;
  private visibilityWorker: Worker | null = null;
  private dispatcher: FrameDispatcher | null = null;
  private readonly cameraSource = new CameraSource();
  private gpsSource: GpsSource | null = null;
  private virtualSource: VirtualDriveSource | null = null;
  private virtualRoute: LoadedRoute | null = null; // set while a virtual drive is running
  private virtualDistanceM = 0; // distance driven so far, from the virtual motion stream
  private latestVehicle: VehicleState | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private ready = false;

  // Tracker + risk engine (swap LiteTracker for a real tracker here later)
  private readonly tracker: Tracker = new LiteTracker();
  private readonly riskEngine: RiskEngine = new DefaultRiskEngine();
  private latestVis: VisibilityResult | null = null;
  private lastDetectionT: number | null = null;
  private vehicleAt = 0; // performance.now() when latestVehicle arrived
  private startedAt = 0;
  private detectionSeq = 0;
  private riskTimer: number | null = null;
  private visionActive = false; // camera/video + detection running
  private lastAlertKey = ''; // ids of the alerts last sent to the UI
  private spokenAlertIds = new Set<string>(); // alerts whose audio has started
  private playingAlert: Alert | null = null; // the alert whose clip is playing now

  constructor(
    private readonly events: OrchestratorEvents,
    private readonly getSettings: () => RuntimeSettings,
    /** Receives every 10 Hz RiskAssessment. Optional until the arbiter exists. */
    private readonly arbiter: ActiveAlertArbiter | null = null,
    /** Plays alerts. Created by the app and unlocked on the Start tap. */
    private readonly audio: AudioEngine | null = null
  ) {}

  public isReady(): boolean {
    return this.ready;
  }

  public getVehicleState(): VehicleState | null {
    return this.latestVehicle;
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

        const detections = toDetections(msg.detections);
        const nowT = performance.now();
        // Ignore late results that arrive after stop()
        if (this.visionActive) {
          this.tracker.update(
            { frameId: ++this.detectionSeq, t: nowT, detections, inferMs: msg.telemetry.inferMs },
            this.latestVehicle
          );
          this.lastDetectionT = nowT;
        }

        this.events.onDetectionResult({
          detections,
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
        this.latestVis = msg.result;
        // if (msg.debug) {
        //   console.log('[vis]', msg.result.band, msg.debug.fogScore.toFixed(2), msg.debug.features);
        // }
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

  /** Opens camera/video, starts optional live GPS, and starts frame dispatch. */
  public async start(
    video: HTMLVideoElement,
    mode: InputSourceMode,
    videoFileUrl: string | null,
    gpsMode: GpsMode = 'gps'
  ): Promise<void> {
    if (!this.ready || !this.detectionWorker || !this.visibilityWorker) {
      throw new Error('Model is not loaded yet.');
    }

    this.tracker.reset();
    this.latestVis = null;
    this.visibilityWorker.postMessage({ type: 'RESET_VISIBILITY' });
    this.lastDetectionT = null;
    this.startedAt = performance.now();

    await this.cameraSource.start(video, mode, videoFileUrl);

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

    if (gpsMode === 'gps') {
      const source: GpsSource = new BrowserGpsSource((msg) =>
        this.events.onError(msg)
      );
      this.gpsSource = source;
      try {
        await source.start((state) => {
          this.latestVehicle = state;
          this.vehicleAt = performance.now();
          this.events.onVehicleState?.(state);
          this.refreshRoad(state, source);
        });
      } catch (err) {
        // Non-fatal: keep vision pipeline running even if GPS is unavailable.
        this.events.onError(err instanceof Error ? err.message : String(err));
      }
    }

    this.ensureDispatcher(video).start();
    this.visionActive = true;
    this.startRiskLoop();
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
    this.virtualRoute = route;
    this.virtualDistanceM = 0;

    if ('wakeLock' in navigator) {
      this.wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    }

    const source = new VirtualDriveSource(route, speedKmh, (snap) => {
      this.virtualDistanceM = snap.distanceM;
      onMotion?.(snap);
    });
    this.virtualSource = source;
    this.gpsSource = source;
    await source.start((state) => {
      this.latestVehicle = state;
      this.vehicleAt = performance.now();
      this.events.onVehicleState?.(state);
      this.refreshRoad(state, source);
    });

    // Run video + YOLO detection side by side (non-fatal if video/model isn't ready)
    if (videoOptions) {
      if (!this.ready || !this.detectionWorker || !this.visibilityWorker) {
        this.events.onError(
          'Model is not loaded, so detection is off. Load the model and start again.'
        );
      } else {
        try {
          await this.cameraSource.start(
            videoOptions.video,
            videoOptions.mode,
            videoOptions.videoFileUrl
          );
          this.startedAt = performance.now();
          this.ensureDispatcher(videoOptions.video).start();
          this.visionActive = true;
        } catch (err) {
          this.events.onError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    this.startRiskLoop();
  }

  public setVirtualSpeedKmh(kmh: number): void {
    this.virtualSource?.setSpeedKmh(kmh);
  }

  private readonly roadProvider = new AwsRoadContextProvider(DEFAULT_ROAD_API_URL);
  private latestRoad: RoadContext | null = null;
  
  public getRoadContext(): RoadContext | null {
    return this.latestRoad;
  }

  /** Called on every vehicle update: fetch AWS road data, or drop it when the setting is off. */
  private refreshRoad(state: VehicleState, source: GpsSource): void {
    if (!this.getSettings().roadContextEnabled) {
      if (this.latestRoad) {
        this.latestRoad = null;
        this.roadProvider.reset();
      }
      return;
    }
    void this.roadProvider.get(state).then((ctx) => {
      // Ignore answers from an old run, or that arrive after the setting was turned off
      if (this.gpsSource === source && this.getSettings().roadContextEnabled) {
        this.latestRoad = ctx;
        this.events.onRoadContext?.(ctx);
      }
    });
  }

  /**
   * Road context for the risk engine. Live AWS data wins when it is fresh ('ok'). Otherwise,
   * during a virtual drive, the bend is read straight off the OSM route, so the engine sees
   * the same bend the map shows without any network call.
   */
  private roadForRisk(now: number): RoadContext {
    if (this.latestRoad?.status === 'ok') return this.latestRoad;

    const route = this.virtualRoute;
    if (route) {
      const bend = findNextBendAlongRoute(route.points, route.cumDistM, this.virtualDistanceM);
      return {
        t: now,
        status: 'ok',
        nextBend: bend ? { distanceM: bend.distanceM, radiusM: bend.radiusM } : null,
      };
    }
    return this.latestRoad ?? { t: now, status: 'unavailable', nextBend: null };
  }

  /** Single place that builds the FrameDispatcher, shared by start() and startVirtual(). */
  private ensureDispatcher(video: HTMLVideoElement): FrameDispatcher {
    if (!this.detectionWorker || !this.visibilityWorker) {
      throw new Error('Model is not loaded yet.');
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
    return this.dispatcher;
  }

  private startRiskLoop(): void {
    this.stopRiskLoop();
    this.riskTimer = window.setInterval(() => this.riskTick(), RISK_TICK_MS);
  }

  private stopRiskLoop(): void {
    if (this.riskTimer !== null) {
      window.clearInterval(this.riskTimer);
      this.riskTimer = null;
    }
  }

  /** 10 Hz: gather the latest inputs and ask the risk engine. */
  private riskTick(): void {
    const now = performance.now();
    // Re-stamp the vehicle with the local clock so now - vehicle.t is always valid,
    // whatever clock the GPS source used.
    const vehicle: VehicleState = this.latestVehicle
      ? { ...this.latestVehicle, t: this.vehicleAt }
      : { t: now, lat: 0, lon: 0, speedMps: null, headingDeg: null, accuracyM: 0, source: 'derived' };

    var riskEngineInput = {
      objects: this.tracker.latest(),
      vis: this.latestVis ?? { frameId: 0, t: now, band: 'unknown', confidence: 0, inferMs: 0 },
      vehicle,
      road: this.roadForRisk(now),
      cfg: DEFAULT_RISK_CONFIG,
      now,
      // No camera running (virtual drive without video): never report a sensor failure.
      // Otherwise count from pipeline start until the first detection arrives.
      lastDetectionTime: this.visionActive ? (this.lastDetectionT ?? this.startedAt) : now,
    };

    // console.log('[RiskInput]', riskEngineInput);

    const assessment = this.riskEngine.assess(riskEngineInput);

    if(assessment.severity === 'info') console.log('[RiskOutput]', assessment);
    // The arbiter decides whether this assessment becomes an alert.
    this.arbiter?.push(assessment);
    const active = this.arbiter?.active(now) ?? [];
    this.publishAlerts(active);
    this.pumpAudio(active);
  }

  /** Sends the on-screen alert list to the UI, only when it actually changed. */
  private publishAlerts(active: Alert[]): void {
    const key = active.map((a) => a.id).join(',');
    if (key === this.lastAlertKey) return;
    this.lastAlertKey = key;
    this.events.onAlerts?.(active);
  }

  /**
   * Audio follows the on-screen list, which is already ordered by (rank, arrival) and already
   * drops expired and popped alerts. One clip at a time: when nothing is playing, voice the
   * first active alert that hasn't been voiced yet. A clip is cut only when a higher-rank
   * alert is waiting.
   */
  private pumpAudio(active: Alert[]): void {
    const audio = this.audio;
    if (!audio) return;

    // Ids never come back once they leave the active list, so forget them
    for (const id of this.spokenAlertIds) {
      if (!active.some((a) => a.id === id)) this.spokenAlertIds.delete(id);
    }

    const next = active.find((a) => !this.spokenAlertIds.has(a.id));
    if (this.playingAlert) {
      const outranked =
        next !== undefined &&
        ALERT_RANK[next.severity] > ALERT_RANK[this.playingAlert.severity];
      if (!outranked) return; // let the current clip finish
      audio.stopAll();
      this.playingAlert = null;
    }
    if (!next) return;

    this.spokenAlertIds.add(next.id);
    this.playingAlert = next;
    const done = () => {
      if (this.playingAlert === next) this.playingAlert = null;
    };
    let result: unknown;
    try {
      result = audio.play(next);
    } catch {
      done();
      return;
    }
    if (result instanceof Promise) result.then(done, done);
    else window.setTimeout(done, FALLBACK_CLIP_MS);
  }

  public stop(): void {
    this.stopRiskLoop();
    this.visionActive = false;
    this.playingAlert = null;
    this.spokenAlertIds.clear();
    this.audio?.stopAll();
    this.arbiter?.reset?.();
    this.lastAlertKey = '';
    this.events.onAlerts?.([]);
    this.tracker.reset();
    this.latestVis = null;
    this.visibilityWorker?.postMessage({type : 'RESET_VISIBILITY'})
    this.lastDetectionT = null;
    this.dispatcher?.stop();
    this.gpsSource?.stop();
    this.gpsSource = null;
    this.virtualSource = null;
    this.virtualRoute = null;
    this.virtualDistanceM = 0;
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
    this.dispatcher = null;
    this.detectionWorker?.terminate();
    this.detectionWorker = null;
    this.visibilityWorker?.terminate();
    this.visibilityWorker = null;
    this.ready = false;
  }
}