import type { ContrastSettings } from '../config/modelConfig';
import type { FrameMeta } from '@fog/contracts';
import type {
  VisibilityEstimateRequest,
  WorkerDetectRequest,
} from '../workers/messages';

export interface DispatcherOptions {
  video: HTMLVideoElement;
  detectionWorker: Worker;
  visibilityWorker: Worker;
  onError: (message: string) => void;
  getContrast: () => ContrastSettings;
  getThresholds: () => { conf: number; iou: number };
  getReturnPreview: () => boolean;
}

// Throttle visibility to 4 Hz (VISIBILITY_INTERVAL_MS = 250).
// Capture a tiny 160×120 bitmap directly via createImageBitmap(video, { resizeWidth: 160, resizeHeight: 120, resizeQuality: 'low' }) — decoupled from detection's full-res bitmap.
const VISIBILITY_INTERVAL_MS = 250; // 4 Hz
const VISIBILITY_WIDTH = 160;
const VISIBILITY_HEIGHT = 120;
/**
 * Latest-frame mailbox dispatcher: never queues frames for either worker.
 */
export class FrameDispatcher {
  private readonly opts: DispatcherOptions;
  private running = false;
  private detectionBusy = false;
  private visibilityBusy = false;
  private lastVisibilityAt = 0;
  private frameId = 0;
  private droppedFrames = 0;
  private callbackHandle: number | null = null;
  private usingRvfc = false;

  constructor(opts: DispatcherOptions) {
    this.opts = opts;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNext();
  }

  public stop(): void {
    this.running = false;
    this.lastVisibilityAt = 0;
    if (this.callbackHandle !== null) {
      if (this.usingRvfc && 'cancelVideoFrameCallback' in this.opts.video) {
        this.opts.video.cancelVideoFrameCallback(this.callbackHandle);
      } else {
        cancelAnimationFrame(this.callbackHandle);
      }
      this.callbackHandle = null;
    }
  }

  public markDetectionWorkerIdle(): void {
    this.detectionBusy = false;
  }

  public markVisibilityWorkerIdle(): void {
    this.visibilityBusy = false;
  }

  public getDroppedFrames(): number {
    return this.droppedFrames;
  }

  private scheduleNext(): void {
    if (!this.running) return;
    const video = this.opts.video;
    if ('requestVideoFrameCallback' in video) {
      this.usingRvfc = true;
      this.callbackHandle = video.requestVideoFrameCallback(() => {
        this.callbackHandle = null;
        void this.onFrame();
      });
    } else {
      this.usingRvfc = false;
      this.callbackHandle = requestAnimationFrame(() => {
        this.callbackHandle = null;
        void this.onFrame();
      });
    }
  }

  private async onFrame(): Promise<void> {
    if (!this.running) return;
    const video = this.opts.video;

    if (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      const now  = performance.now();
      const sendToDetection = !this.detectionBusy;
      const sendToVisibility = !this.visibilityBusy && now - this.lastVisibilityAt >= VISIBILITY_INTERVAL_MS;

      if (!sendToDetection) {
        this.droppedFrames += 1;
      }

      if (sendToDetection || sendToVisibility) {
        let detectionBitmap: ImageBitmap | null = null;
        let visibilityBitmap: ImageBitmap | null = null;

        try {
          if (sendToDetection){
            detectionBitmap = await createImageBitmap(video);
          }
          if (sendToVisibility){
            visibilityBitmap = await createImageBitmap(video, {
              resizeWidth: VISIBILITY_WIDTH,
              resizeHeight: VISIBILITY_HEIGHT,
              resizeQuality: 'low',
            });
          }
          if (!this.running) {
            detectionBitmap?.close();
            visibilityBitmap?.close();
            return;
          }

          const frameId = ++this.frameId;
          const refBitmap = detectionBitmap ?? visibilityBitmap!;
          const meta: FrameMeta = {
            id: frameId,
            t: now,
            w: refBitmap.width,
            h: refBitmap.height,
          };

          if (detectionBitmap) {
            try {
              const { conf, iou } = this.opts.getThresholds();
              const msg: WorkerDetectRequest = {
                type: 'DETECT',
                bitmap: detectionBitmap,
                meta,
                contrast: this.opts.getContrast(),
                confThreshold: conf,
                iouThreshold: iou,
                returnPreview: this.opts.getReturnPreview(),
              };
              this.opts.detectionWorker.postMessage(msg, [detectionBitmap]);
              this.detectionBusy = true;
              detectionBitmap = null;
            } catch (error) {
              detectionBitmap?.close();
              detectionBitmap = null;
              this.opts.onError(
                error instanceof Error ? error.message : String(error)
              );
            }
          }

          if (visibilityBitmap) {
            try {
              const msg: VisibilityEstimateRequest = {
                type: 'ESTIMATE_VISIBILITY',
                bitmap: visibilityBitmap,
                meta,
              };
              this.opts.visibilityWorker.postMessage(msg, [visibilityBitmap]);
              this.visibilityBusy = true;
              this.lastVisibilityAt = now;
              visibilityBitmap = null;
            } catch (error) {
              visibilityBitmap?.close();
              visibilityBitmap = null;
              this.opts.onError(
                error instanceof Error ? error.message : String(error)
              );
            }
          }
        } catch (error) {
          detectionBitmap?.close();
          visibilityBitmap?.close();
          this.opts.onError(
            error instanceof Error ? error.message : String(error)
          );
        }
      }
    }

    this.scheduleNext();
  }
}
