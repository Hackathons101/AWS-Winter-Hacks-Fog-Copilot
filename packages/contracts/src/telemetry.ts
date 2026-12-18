import type { Ms } from './frame';
export interface TelemetryEvent { t: Ms; type: 'alert' | 'perf' | 'error'; data: Record<string, unknown> }
export interface TelemetrySink { log(e: TelemetryEvent): void; flush(): Promise<void> }