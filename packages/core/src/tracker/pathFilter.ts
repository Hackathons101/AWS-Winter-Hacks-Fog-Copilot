import type { Detection } from '@fog/contracts';

type Box = Detection['box'];
const EPS = 1e-9;

/**
 * Trapezoid centred on x = 0.5, so only the ego lane counts:
 *   box bottom at y = 0.2 -> apex (only x = 0.5)
 *   box bottom at y = 0.5 -> x from 35% to 65%
 *   box bottom at y = 1.0 -> x from 10% to 90%
 * Tests the box bottom-centre. Edges are inclusive.
 */
export function isInPath(box: Box): boolean {
  const [x, y, w, h] = box;
  const centreX = x + w / 2;
  const bottomY = Math.min(y + h, 1);
  if (bottomY < 0.2 - EPS) return false;
  const t = (bottomY - 0.2) / 0.2; // 0 at the apex, 4 at the bottom edge
  const left = 0.5 - 0.1 * t;
  const right = 0.5 + 0.1 * t;
  return centreX >= left - EPS && centreX <= right + EPS;
}