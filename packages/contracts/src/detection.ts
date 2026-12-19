import type { Ms, FrameMeta } from './frame';
export type Cls = 'car' | 'truck' | 'bus' | 'two_wheeler' | 'person' | 'animal' | 'auto_rickshaw';
/** box normalised 0..1 */
export interface Detection {
  cls: Cls;
  box: [x: number, y: number, w: number, h: number];
  conf: number;
  isRoadHazard?: boolean;
}
export interface DetectionResult { frameId: number; t: Ms; detections: Detection[]; inferMs: number }
export interface Detector {
  init(model: string): Promise<void>;
  detect(f: ImageBitmap, m: FrameMeta): Promise<DetectionResult>;
}