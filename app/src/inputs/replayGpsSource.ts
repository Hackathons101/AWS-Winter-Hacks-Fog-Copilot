import type { GpsSource, VehicleState } from '@fog/contracts';
import { bearingDeg } from '@fog/core';

interface Waypoint {
  lat: number;
  lon: number;
  speedMps: number;
}

/** Sample curved highway track (loops every 1s) for indoor testing & demos. */
const SAMPLE_TRACK: readonly Waypoint[] = [
  { lat: 28.4595, lon: 77.0266, speedMps: 12.5 },
  { lat: 28.45962, lon: 77.02662, speedMps: 13.0 },
  { lat: 28.45974, lon: 77.02666, speedMps: 13.2 },
  { lat: 28.45985, lon: 77.02674, speedMps: 12.0 },
  { lat: 28.45994, lon: 77.02685, speedMps: 10.5 },
  { lat: 28.46, lon: 77.02699, speedMps: 9.8 },
  { lat: 28.46003, lon: 77.02714, speedMps: 11.0 },
  { lat: 28.46004, lon: 77.02729, speedMps: 12.8 },
];

export class ReplayGpsSource implements GpsSource {
  private timerId: number | null = null;
  private index = 0;

  constructor(
    private readonly track: readonly Waypoint[] = SAMPLE_TRACK,
    private readonly intervalMs = 1000
  ) {}

  public async start(cb: (s: VehicleState) => void): Promise<void> {
    this.stop();
    this.index = 0;

    const emit = () => {
      const curr = this.track[this.index];
      const next = this.track[(this.index + 1) % this.track.length];
      cb({
        t: Date.now(),
        lat: curr.lat,
        lon: curr.lon,
        speedMps: curr.speedMps,
        headingDeg: bearingDeg(curr.lat, curr.lon, next.lat, next.lon),
        accuracyM: 3,
        source: 'replay',
      });
      this.index = (this.index + 1) % this.track.length;
    };

    emit();
    this.timerId = window.setInterval(emit, this.intervalMs);
  }

  public stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}