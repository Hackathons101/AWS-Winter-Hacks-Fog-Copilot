import type { GpsSource, VehicleState } from '@fog/contracts';
import { deriveMotion, haversineDistanceM } from '@fog/core';

export class BrowserGpsSource implements GpsSource {
  private watchId: number | null = null;
  private lastAnchor: VehicleState | null = null;

  constructor(private readonly onError?: (message: string) => void) {}

  public async start(cb: (s: VehicleState) => void): Promise<void> {
    if (!('geolocation' in navigator)) {
      throw new Error('Geolocation API is not available in this browser.');
    }

    this.stop();
    this.lastAnchor = null;

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const raw: VehicleState = {
          t: pos.timestamp || Date.now(),
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          speedMps:
            typeof pos.coords.speed === 'number' &&
            Number.isFinite(pos.coords.speed) &&
            pos.coords.speed >= 0
              ? pos.coords.speed
              : null,
          headingDeg:
            typeof pos.coords.heading === 'number' &&
            Number.isFinite(pos.coords.heading) &&
            pos.coords.heading >= 0
              ? pos.coords.heading % 360
              : null,
          accuracyM: pos.coords.accuracy,
          source: 'gps',
        };

        if (!this.lastAnchor) {
          this.lastAnchor = raw;
          cb(raw);
          return;
        }

        const state = deriveMotion(this.lastAnchor, raw);
        const movedM = haversineDistanceM(
          this.lastAnchor.lat,
          this.lastAnchor.lon,
          raw.lat,
          raw.lon
        );
        if (
          state.source === 'derived' ||
          (raw.speedMps !== null && raw.headingDeg !== null) ||
          movedM >= Math.max(3, raw.accuracyM * 0.5)
        ) {
          this.lastAnchor = raw;
        }
        cb(state);
      },
      (err) => {
        this.onError?.(`GPS error: ${err.message}`);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 10000,
      }
    );
  }

  public stop(): void {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this.lastAnchor = null;
  }
}