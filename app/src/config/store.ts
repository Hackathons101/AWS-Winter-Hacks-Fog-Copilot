/** Runtime defaults for detection. Persisting to localStorage and feature flags come later. */
export const DEFAULT_CONF_THRESHOLD = 0.35;
export const IOU_THRESHOLD = 0.45;
export const DEFAULT_SHOW_PREPASS_PREVIEW = true;
export const DEFAULT_ROAD_API_URL = import.meta.env.VITE_ROAD_API_URL?.trim() || '';
export const DEFAULT_ROAD_CONTEXT_ENABLED = Boolean(DEFAULT_ROAD_API_URL);

/**
 * Built-in demo foggy clip path. Place your file at:
 *   app/public/videos/fog_demo.mp4
 * Or override with VITE_DEMO_VIDEO_URL (e.g. an S3/CloudFront MP4 URL).
 */
export const DEMO_FOG_VIDEO_URL =
  import.meta.env.VITE_DEMO_VIDEO_URL?.trim() || '/videos/fog_demo.mp4';