import { DEMO_FOG_VIDEO_URL } from '../config/store';

export type InputSourceMode = 'camera' | 'video' | 'demo';

/**
 * Manages attaching the rear camera stream, an uploaded local clip, or the
 * built-in demo foggy clip to an HTMLVideoElement and cleanly releasing tracks.
 */
export class CameraSource {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;

  public async start(
    video: HTMLVideoElement,
    mode: InputSourceMode,
    videoFileUrl: string | null
  ): Promise<void> {
    this.stop();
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
    } else if (mode === 'demo') {
      const url = DEMO_FOG_VIDEO_URL;
      const check = await fetch(url, { method: 'HEAD' }).catch(() => null);
      const contentType = check?.headers.get('content-type') ?? '';
      if (!check || !check.ok || contentType.includes('text/html')) {
        throw new Error(
          `Demo fog clip not found (${url}). Place your video at app/public/videos/fog_demo.mp4 or set VITE_DEMO_VIDEO_URL.`
        );
      }
      video.srcObject = null;
      video.src = url;
      video.crossOrigin = 'anonymous';
      video.loop = true;
      video.muted = true;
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
  }

  public stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
  }
}