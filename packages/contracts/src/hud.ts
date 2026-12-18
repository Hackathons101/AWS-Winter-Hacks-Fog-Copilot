import type { TrackedObject } from './risk';
import type { VisBand } from './visibility';
import type { Alert } from './alert';
export interface Hud {
  render(s: { frame?: ImageBitmap; objects: TrackedObject[]; vis: VisBand; speedKmh: number | null; alert: Alert | null }): void;
}