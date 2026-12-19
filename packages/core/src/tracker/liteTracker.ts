import type { DetectionResult, Tracker, TrackedObject, VehicleState } from '@fog/contracts';
import { LITE_DEFAULTS, type LiteParams } from './constants';
import { isInPath } from './pathFilter';
import { isGrowing } from './growth';

export class LiteTracker implements Tracker {
  private history: (number | null)[] = [];
  private current: TrackedObject[] = [];

  constructor(private readonly p: LiteParams = LITE_DEFAULTS) {}

  // `vehicle` is unused for now but kept to satisfy the Tracker contract.
  update(res: DetectionResult, _vehicle: VehicleState | null): TrackedObject[] {
    const objs: TrackedObject[] = res.detections.map((d, i) => ({
      id: i,
      cls: d.cls,
      box: d.box,
      distM: null,
      closingMps: null,
      ttcS: null,
      inPath: isInPath(d.box),
      stopped: false,
    }));

    const lead = this.pickLead(objs);
    this.history.push(lead ? lead.box[3] : null);
    while (this.history.length > this.p.windowFrames) this.history.shift();

    if (lead && isGrowing(this.history, this.p)) lead.approaching = true;

    this.current = objs;
    return objs;
  }

  latest(): TrackedObject[] {
    return this.current;
  }

  reset(): void {
    this.history = [];
    this.current = [];
  }

  private pickLead(objs: TrackedObject[]): TrackedObject | null {
    let best: TrackedObject | null = null;
    for (const o of objs) {
      if (!o.inPath || !this.p.vehicleClasses.includes(o.cls)) continue;
      if (!best || o.box[3] > best.box[3]) best = o;
    }
    return best;
  }
}