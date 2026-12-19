import type { Detection } from '@fog/contracts';

export function drawDetections(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement | null,
  detections: Detection[]
): void {
  if (!canvas || !video) return;

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  if (canvas.width !== vw || canvas.height !== vh) {
    canvas.width = vw;
    canvas.height = vh;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.lineWidth = Math.max(2, Math.round(vw / 320));
  ctx.font = `600 ${Math.max(14, Math.round(vw / 42))}px system-ui, sans-serif`;

  for (const detection of detections) {
    const [normalizedX, normalizedY, normalizedWidth, normalizedHeight] = detection.box;
    const x = normalizedX * vw;
    const y = normalizedY * vh;
    const w = normalizedWidth * vw;
    const h = normalizedHeight * vh;

    const color = detection.isRoadHazard ? '#22d3ee' : '#a3e635';
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, w, h);

    const text = `${detection.cls} ${Math.round(detection.conf * 100)}%`;
    const textWidth = ctx.measureText(text).width;
    const pad = 6;
    const labelH = Math.max(20, Math.round(vw / 34));
    const labelY = Math.max(0, y - labelH);

    ctx.fillStyle = 'rgba(7, 11, 18, 0.82)';
    ctx.fillRect(x, labelY, textWidth + pad * 2, labelH);

    ctx.fillStyle = color;
    ctx.fillText(text, x + pad, labelY + labelH - 6);
  }
}

/** Draws the contrast-stretched YOLO input preview. Always closes the bitmap. */
export function drawPrepassPreview(
  canvas: HTMLCanvasElement | null,
  bitmap: ImageBitmap
): void {
  if (!canvas) {
    bitmap.close();
    return;
  }
  if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
  }
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
}