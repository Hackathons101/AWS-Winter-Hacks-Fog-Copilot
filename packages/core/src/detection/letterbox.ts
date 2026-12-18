export interface LetterboxMeta {
  scale: number; padX: number; padY: number;
  srcWidth: number; srcHeight: number; inputSize: number;
}

export function computeLetterbox(srcW: number, srcH: number, N: number) {
  const scale = Math.min(N / srcW, N / srcH);
  const scaledW = Math.round(srcW * scale);
  const scaledH = Math.round(srcH * scale);
  const padX = Math.floor((N - scaledW) / 2);
  const padY = Math.floor((N - scaledH) / 2);
  const meta: LetterboxMeta = { scale, padX, padY, srcWidth: srcW, srcHeight: srcH, inputSize: N };
  return { meta, scaledW, scaledH };
}

/** Model-space box -> normalised 0..1 box in the original frame. */
export function unletterbox(
  b: { x1: number; y1: number; x2: number; y2: number },
  lb: LetterboxMeta
) {
  const ox1 = Math.max(0, (b.x1 - lb.padX) / lb.scale);
  const oy1 = Math.max(0, (b.y1 - lb.padY) / lb.scale);
  const ox2 = Math.min(lb.srcWidth, (b.x2 - lb.padX) / lb.scale);
  const oy2 = Math.min(lb.srcHeight, (b.y2 - lb.padY) / lb.scale);
  return {
    x: ox1 / lb.srcWidth,
    y: oy1 / lb.srcHeight,
    width: Math.max(0, (ox2 - ox1) / lb.srcWidth),
    height: Math.max(0, (oy2 - oy1) / lb.srcHeight),
  };
}