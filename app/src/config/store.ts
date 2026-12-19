/** Runtime defaults for detection. Persisting to localStorage and feature flags come later. */
export const DEFAULT_CONF_THRESHOLD = 0.35;
export const IOU_THRESHOLD = 0.45;
export const DEFAULT_SHOW_PREPASS_PREVIEW = true;
export const DEFAULT_ROAD_API_URL = import.meta.env.VITE_ROAD_API_URL?.trim() || '';
export const DEFAULT_ROAD_CONTEXT_ENABLED = Boolean(DEFAULT_ROAD_API_URL);