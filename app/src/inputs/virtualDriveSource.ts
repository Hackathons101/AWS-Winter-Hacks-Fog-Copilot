import type { GpsSource, VehicleState } from '@fog/contracts';
import {
  sampleRouteAtDistance,
  type LoadedRoute,
} from './roadPresets';

export interface VirtualMotionSnapshot {
  lat: number;
  lon: number;
  headingDeg: number;
  speedKmh: number;
  distanceM: number;
  totalLengthM: number;
  loopCount: number;
}

const VEHICLE_EMIT_INTERVAL_MS = 500;

/**
 * Simulates continuous smooth driving along a real fetched OpenStreetMap route.
 * Uses requestAnimationFrame for 60 FPS arrow gliding on the map while emitting
 * VehicleState snapshots at ~2 Hz to the Orchestrator / AWS Road API.
 */
export class VirtualDriveSource implements GpsSource {
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private lastEmitTs = 0;
  private totalDrivenM = 0;
  private speedKmh: number;
  private route: LoadedRoute;
  private onMotion?: (snap: VirtualMotionSnapshot) => void;

  constructor(
    route: LoadedRoute,
    initialSpeedKmh: number,
    onMotion?: (snap: VirtualMotionSnapshot) => void
  ) {
    this.route = route;
    this.speedKmh = initialSpeedKmh;
    this.onMotion = onMotion;
  }

  public setSpeedKmh(kmh: number): void {
    this.speedKmh = Math.max(5, Math.min(140, kmh));
  }

  public setMotionListener(cb?: (snap: VirtualMotionSnapshot) => void): void {
    this.onMotion = cb;
  }

  public async start(cb: (s: VehicleState) => void): Promise<void> {
    this.stop();
    this.totalDrivenM = 0;
    this.lastFrameTs = performance.now();
    this.lastEmitTs = 0;

    const tick = (now: number) => {
      const dtS = Math.min(0.25, Math.max(0, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;

      const speedMps = this.speedKmh / 3.6;
      this.totalDrivenM += speedMps * dtS;

      const total = this.route.totalLengthM;
      const distOnRouteM = total > 0 ? this.totalDrivenM % total : 0;
      const loopCount = total > 0 ? Math.floor(this.totalDrivenM / total) + 1 : 1;
      const sample = sampleRouteAtDistance(
        this.route.points,
        this.route.cumDistM,
        distOnRouteM
      );

      this.onMotion?.({
        lat: sample.lat,
        lon: sample.lon,
        headingDeg: sample.headingDeg,
        speedKmh: this.speedKmh,
        distanceM: this.totalDrivenM,
        totalLengthM: total,
        loopCount,
      });

      if (now - this.lastEmitTs >= VEHICLE_EMIT_INTERVAL_MS || this.lastEmitTs === 0) {
        this.lastEmitTs = now;
        cb({
          t: Date.now(),
          lat: sample.lat,
          lon: sample.lon,
          speedMps,
          headingDeg: sample.headingDeg,
          accuracyM: 2,
          source: 'replay',
        });
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
