export type InputSourceMode = 'camera' | 'video';

/**
 * Manages attaching either the rear camera stream or a local video clip
 * to an HTMLVideoElement and cleanly releasing tracks on stop.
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