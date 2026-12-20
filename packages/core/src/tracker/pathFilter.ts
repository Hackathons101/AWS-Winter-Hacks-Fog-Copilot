import type { Detection } from '@fog/contracts';

type Box = Detection['box'];
const EPS = 1e-9;

/**
 * Trapezoid: x from 0-100% at y=1.0 to 20-80% at y=0.5.
 * Tests the box bottom-centre. Edges are inclusive.
 */
export function isInPath(box: Box): boolean {
  const [x, y, w, h] = box;
  const px = x + w / 2;
  const py = Math.min(y + h, 1);
  if (py < 0.3 - EPS) return false;
  const t = (py - 0.5) / 0.5; // 0 at the apex, 1 at the bottom edge
  const left = 0.2 - 0.2 * t;
  const right = 0.8 + 0.2 * t;
  return px >= left - EPS && px <= right + EPS;
}