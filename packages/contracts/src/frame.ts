export type Ms = number;
export interface FrameMeta { id: number; t: Ms; w: number; h: number }
export interface FrameSource {
  start(cb: (f: ImageBitmap, m: FrameMeta) => void): Promise<void>;
  stop(): void;
}
export interface Dehazer { enhance(f: ImageBitmap): Promise<ImageBitmap> }