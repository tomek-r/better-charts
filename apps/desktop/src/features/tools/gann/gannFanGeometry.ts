import { fibFanPriceRay, fibFanTimeRay, type FibFanAnchorPoints, type FibFanRay } from '../fibonacci/fibFanGeometry';

/**
 * The geometry of the Gann fan in plain arithmetic: the point the ray of one ratio passes through from
 * the two anchors A and B, and so the direction every ray of the fan leaves A in.
 */

/**
 * The ray of one ratio, from A through the point the ratio marks inside the box of A and B, in its
 * colour. A ratio of 1 or below marks its point on B's row, `dx * ratio` across from A; a ratio above 1
 * marks it on B's column, `dy / ratio` down from A. The 1/1 ray therefore passes through B itself. Null
 * while the two anchors leave the ray no direction at all.
 */
export function gannFanRay(anchors: FibFanAnchorPoints, ratio: number, color: string): FibFanRay | null {
  const dx = anchors.pointB.x - anchors.pointA.x;
  const dy = anchors.pointB.y - anchors.pointA.y;
  if (ratio > 1) {
    return fibFanPriceRay(anchors, anchors.pointA.y + dy / ratio, color);
  }
  return fibFanTimeRay(anchors, anchors.pointA.x + dx * ratio, color);
}
