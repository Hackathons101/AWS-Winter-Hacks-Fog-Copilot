import type {
  RoadContext,
  RoadContextProvider,
  RoadContextRequest,
  RoadContextResponse,
  VehicleState,
} from '@fog/contracts';
import { angleDiffDeg, haversineDistanceM } from '@fog/core';

const LOOKAHEAD_M = 400;
const REFETCH_DIST_M = 50;
const REFETCH_HEADING_DEG = 25;
const REFETCH_INTERVAL_MS = 12_000;
const STALE_AFTER_MS = 15_000;
const EXPIRE_AFTER_MS = 30_000;
const FETCH_TIMEOUT_MS = 4_500;
const MAX_GPS_ACCURACY_M = 50;
const BACKOFF_BASE_MS = 2_000; // wait after the 1st failure, doubling each time
const BACKOFF_MAX_MS = 30_000;

interface CachedResult {
  t: number;
  lat: number;
  lon: number;
  headingDeg: number;
  nextBend: RoadContext['nextBend'];
}

export class AwsRoadContextProvider implements RoadContextProvider {
  private last: CachedResult | null = null;
  private inFlight = false;
  private controller: AbortController | null = null;
  private failures = 0; // consecutive failed fetches
  private retryAt = 0; // performance.now() before which we won't try again
  private warnedNoUrl = false;

  constructor(private readonly apiUrl: string) {}

  public reset(): void {
    this.controller?.abort();
    this.controller = null;
    this.inFlight = false;
    this.last = null;
    this.failures = 0;
    this.retryAt = 0;
  }

  public async get(v: VehicleState): Promise<RoadContext> {
    if (!this.apiUrl) {
      if (!this.warnedNoUrl) {
        this.warnedNoUrl = true;
        console.warn('[RoadContext] No road API URL configured, so road context stays unavailable.');
      }
      return { t: v.t, status: 'unavailable', nextBend: null };
    }

    const canFetchHeading =
      v.headingDeg !== null &&
      (v.source === 'replay' || v.accuracyM <= MAX_GPS_ACCURACY_M);

    const shouldFetch =
      canFetchHeading &&
      !this.inFlight &&
      performance.now() >= this.retryAt &&
      this.needsRefresh(v);

    if (shouldFetch) {
      await this.fetchRoad(v);
    }

    return this.buildContext(v);
  }

  private needsRefresh(v: VehicleState): boolean {
    if (!this.last || v.headingDeg === null) return true;
    const ageMs = v.t - this.last.t;
    const movedM = haversineDistanceM(this.last.lat, this.last.lon, v.lat, v.lon);
    const turnedDeg = angleDiffDeg(this.last.headingDeg, v.headingDeg);
    return (
      ageMs >= REFETCH_INTERVAL_MS ||
      movedM >= REFETCH_DIST_M ||
      turnedDeg >= REFETCH_HEADING_DEG
    );
  }

  private async fetchRoad(v: VehicleState): Promise<void> {
    if (v.headingDeg === null) return;
    this.inFlight = true;
    const controller = new AbortController();
    this.controller = controller;
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      FETCH_TIMEOUT_MS
    );

    const payload: RoadContextRequest = {
      lat: v.lat,
      lon: v.lon,
      headingDeg: v.headingDeg,
      lookaheadM: LOOKAHEAD_M,
    };

    try {
      const res = await fetch(this.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Road API HTTP ${res.status}`);
      const data = (await res.json()) as RoadContextResponse;
      if (this.controller !== controller) return; // reset() ran while we were waiting

      this.failures = 0;
      this.retryAt = 0;
      this.last = {
        t: v.t,
        lat: v.lat,
        lon: v.lon,
        headingDeg: v.headingDeg,
        nextBend: data.nextBend ?? null,
      };
    } catch (err) {
      // Keep this.last so buildContext degrades gracefully to 'stale' / 'unavailable'.
      if (this.controller === controller) {
        this.failures++;
        const waitMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (this.failures - 1));
        this.retryAt = performance.now() + waitMs;
        const reason =
          err instanceof DOMException && err.name === 'AbortError'
            ? `timed out after ${FETCH_TIMEOUT_MS} ms`
            : err instanceof Error
              ? err.message
              : String(err);
        console.warn(
          `[RoadContext] fetch failed (${reason}); attempt ${this.failures}, retrying in ${Math.round(waitMs / 1000)} s`
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      // Only touch shared state if reset() hasn't already replaced this request
      if (this.controller === controller) {
        this.controller = null;
        this.inFlight = false;
      }
    }
  }

  private buildContext(v: VehicleState): RoadContext {
    if (!this.last) {
      return { t: v.t, status: 'unavailable', nextBend: null };
    }
    const ageMs = v.t - this.last.t;
    if (ageMs >= EXPIRE_AFTER_MS) {
      return { t: v.t, status: 'unavailable', nextBend: null };
    }

    let nextBend = this.last.nextBend;
    if (nextBend) {
      const movedM = haversineDistanceM(this.last.lat, this.last.lon, v.lat, v.lon);
      nextBend = {
        distanceM: Math.max(0, Math.round(nextBend.distanceM - movedM)),
        radiusM: nextBend.radiusM,
      };
    }

    return {
      t: v.t,
      status: ageMs < STALE_AFTER_MS ? 'ok' : 'stale',
      nextBend,
    };
  }
}