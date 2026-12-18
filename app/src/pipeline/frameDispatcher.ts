import type { ContrastSettings } from '../config/modelConfig';
import type { WorkerDetectRequest } from '../workers/messages';

export interface DispatcherOptions {
  video: HTMLVideoElement;
  worker: Worker;
  getContrast: () => ContrastSettings;
  getThresholds: () => { conf: number; iou: number };
  getReturnPreview: () => boolean;
}

/**
 * Latest-frame mailbox dispatcher: never queues frames.
 * Drops incoming video frames if Worker 1 is currently busy so latency stays flat.
 */
export class FrameDispatcher {
  private readonly opts: DispatcherOptions;
  private running = false;
  private busy = false;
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
    this.busy = false;
    this.scheduleNext();
  }

  public stop(): void {
    this.running = false;
    if (this.callbackHandle !== null) {
      if (this.usingRvfc && 'cancelVideoFrameCallback' in this.opts.video) {
        this.opts.video.cancelVideoFrameCallback(this.callbackHandle);
      } else {
        cancelAnimationFrame(this.callbackHandle);
      }
      this.callbackHandle = null;
    }
  }

  public markWorkerIdle(): void {
    this.busy = false;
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
        void this.onFrame();
      });
    } else {
      this.usingRvfc = false;
      this.callbackHandle = requestAnimationFrame(() => {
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
      if (this.busy) {
        this.droppedFrames += 1;
      } else {
        this.busy = true;
        try {
          const bitmap = await createImageBitmap(video);
          if (!this.running) {
            bitmap.close();
            return;
          }
          const { conf, iou } = this.opts.getThresholds();
          const msg: WorkerDetectRequest = {
            type: 'DETECT',
            frameId: ++this.frameId,
            bitmap,
            contrast: this.opts.getContrast(),
            confThreshold: conf,
            iouThreshold: iou,
            returnPreview: this.opts.getReturnPreview(),
          };
          this.opts.worker.postMessage(msg, [bitmap]);
        } catch {
          this.busy = false;
        }
      }
    }

    this.scheduleNext();
  }
}
