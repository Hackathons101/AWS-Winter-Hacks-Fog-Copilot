import { describe, it, expect } from 'vitest';
import type { Cls, Detection, DetectionResult } from '@fog/contracts';
import { LiteTracker } from './liteTracker';
import { LITE_DEFAULTS } from './constants';

const det = (cls: Cls, x: number, h: number): Detection => ({ cls, box: [x, 0.9 - h, 0.1, h], conf: 0.9 });
const res = (detections: Detection[], i = 0): DetectionResult => ({ frameId: i, t: i * 100, detections, inferMs: 5 });

// Fixed 5-frame window, so the cases below keep their meaning when LITE_DEFAULTS is retuned.
const P5 = { ...LITE_DEFAULTS, windowFrames: 5, minPresent: 4, growthRatio: 1.1 };

describe('LiteTracker (fixed 5-frame window)', () => {
  it('picks the taller of two in-lane vehicles', () => {
    const t = new LiteTracker(P5);
    const out = t.update(res([det('car', 0.45, 0.2), det('truck', 0.42, 0.3)]), null);
    expect(out.map((o) => o.inPath)).toEqual([true, true]);
    // feed growing heights for the taller one
    t.reset();
    let last = out;
    [0.3, 0.32, 0.34, 0.36, 0.4].forEach((h, i) => {
      last = t.update(res([det('car', 0.45, 0.2), det('truck', 0.42, h)], i), null);
    });
    expect(last[1].approaching).toBe(true);
    expect(last[0].approaching).toBeUndefined();
  });

  it('empty detections push null (breaks the run)', () => {
    const t = new LiteTracker(P5);
    [0.1, 0.12].forEach((h, i) => t.update(res([det('car', 0.45, h)], i), null));
    t.update(res([]), null);
    t.update(res([]), null);
    const out = t.update(res([det('car', 0.45, 0.2)], 4), null); // only 3 present in window
    expect(out[0].approaching).toBeUndefined();
  });

  it('reset() clears history', () => {
    const t = new LiteTracker(P5);
    [0.1, 0.11, 0.12, 0.13].forEach((h, i) => t.update(res([det('car', 0.45, h)], i), null));
    t.reset();
    expect(t.latest()).toEqual([]);
    const out = t.update(res([det('car', 0.45, 0.2)], 9), null);
    expect(out[0].approaching).toBeUndefined();
  });

  it('without reset() the same sequence is flagged (so the reset test above is meaningful)', () => {
    const t = new LiteTracker(P5);
    [0.1, 0.11, 0.12, 0.13].forEach((h, i) => t.update(res([det('car', 0.45, h)], i), null));
    const out = t.update(res([det('car', 0.45, 0.2)], 4), null);
    expect(out[0].approaching).toBe(true);
  });
});

describe('LiteTracker (current LITE_DEFAULTS)', () => {
  const { windowFrames, growthRatio } = LITE_DEFAULTS;
  const top = 0.15 * (growthRatio + 0.5);
  const heights = Array.from({ length: windowFrames }, (_, i) => 0.15 + ((top - 0.15) * i) / (windowFrames - 1));

  it('flags an in-lane vehicle that keeps growing over a full window', () => {
    const t = new LiteTracker();
    let last = t.update(res([]), null);
    heights.forEach((h, i) => (last = t.update(res([det('car', 0.45, h)], i), null)));
    expect(last[0].approaching).toBe(true);
  });

  it('does not flag a steady in-lane vehicle', () => {
    const t = new LiteTracker();
    let last = t.update(res([]), null);
    for (let i = 0; i < windowFrames + 2; i++) last = t.update(res([det('car', 0.45, 0.2)], i), null);
    expect(last[0].approaching).toBeUndefined();
  });
});

describe('LiteTracker (any params)', () => {
  it('fills the lite fields', () => {
    const o = new LiteTracker().update(res([det('car', 0.45, 0.2)]), null)[0];
    expect(o).toMatchObject({ id: 0, distM: null, closingMps: null, ttcS: null, stopped: false, inPath: true });
  });

  it('ignores an out-of-lane vehicle', () => {
    const t = new LiteTracker();
    let last = t.update(res([]), null);
    [0.1, 0.12, 0.14, 0.16, 0.2].forEach((h, i) => (last = t.update(res([det('car', 0.0, h)], i), null)));
    expect(last[0].inPath).toBe(false);
    expect(last[0].approaching).toBeUndefined();
  });

  it('steady in-lane vehicle is not approaching', () => {
    const t = new LiteTracker();
    let last = t.update(res([]), null);
    for (let i = 0; i < 6; i++) last = t.update(res([det('car', 0.45, 0.2)], i), null);
    expect(last[0].approaching).toBeUndefined();
  });

  it('latest() returns the last update', () => {
    const t = new LiteTracker();
    const out = t.update(res([det('bus', 0.45, 0.2)]), null);
    expect(t.latest()).toBe(out);
  });
});