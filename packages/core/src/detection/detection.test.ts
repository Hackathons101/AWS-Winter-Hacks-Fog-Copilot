import { describe, it, expect } from 'vitest';
import { nms, iou } from './nms';
import { computeLetterbox, unletterbox } from './letterbox';

const box = (x1: number, y1: number, x2: number, y2: number, score: number, classId = 0) =>
  ({ x1, y1, x2, y2, score, classId });

describe('nms', () => {
  it('suppresses overlapping same-class boxes, keeps the higher score', () => {
    const out = nms([box(0, 0, 10, 10, 0.6), box(1, 1, 10, 10, 0.9)], 0.45);
    expect(out).toHaveLength(1);
    expect(out[0].score).toBe(0.9);
  });
  it('keeps overlapping boxes of different classes', () => {
    expect(nms([box(0, 0, 10, 10, 0.9, 0), box(0, 0, 10, 10, 0.8, 1)], 0.45)).toHaveLength(2);
  });
  it('iou of identical boxes is 1', () => {
    expect(iou(box(0, 0, 4, 4, 1), box(0, 0, 4, 4, 1))).toBeCloseTo(1);
  });
});

describe('letterbox', () => {
  it('computes padding for 640x480 into 320', () => {
    const { meta, scaledW, scaledH } = computeLetterbox(640, 480, 320);
    expect(meta.scale).toBe(0.5);
    expect([scaledW, scaledH, meta.padX, meta.padY]).toEqual([320, 240, 0, 40]);
  });
  it('maps the full content area back to the full frame', () => {
    const { meta } = computeLetterbox(640, 480, 320);
    const r = unletterbox({ x1: 0, y1: 40, x2: 320, y2: 280 }, meta);
    expect(r.x).toBeCloseTo(0); expect(r.y).toBeCloseTo(0);
    expect(r.width).toBeCloseTo(1); expect(r.height).toBeCloseTo(1);
  });
});