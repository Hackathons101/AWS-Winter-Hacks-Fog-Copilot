import type { Ms, FrameMeta } from './frame';
export type VisBand = 'low' | 'medium' | 'high' | 'unknown';
export interface VisibilityResult { frameId: number; t: Ms; band: VisBand; confidence: number; inferMs: number }
export interface VisibilityEstimator { estimate(f: ImageBitmap, m: FrameMeta): Promise<VisibilityResult> }