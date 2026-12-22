import type { PanePoint } from '../geometry/lineGeometry';

/**
 * The pen the freehand drawings are painted with: the pane polyline of one stroke. A stroke is stored as it
 * was drawn and smoothed only where it is painted, so the same anchors can be painted at any pane size and a
 * drag still moves the anchors themselves. Everything here is pure arithmetic on pane points.
 */

/** The length, in pane px, one part of a split stretch stands for: a stretch is split into step-sized parts. */
const SMOOTHING_STEP_PX = 5;

/** The most parts a stretch is split into, however long it is. */
const MAX_STRETCH_PARTS = 5;

/** How far either side of itself a smoothed point reaches: the point itself and the four either side of it. */
const SMOOTHING_REACH = 4;

/** How many offsets a smoothed point is the mean of. */
const SMOOTHING_TERMS = SMOOTHING_REACH + 1;

/**
 * The pane polyline of a stroke: every stretch between two drawn points split into equal parts, then every
 * point replaced by the mean of the points around it. The polyline ends exactly on the last point drawn, so
 * the pen tip never drifts off the pointer.
 */
export function smoothStrokePoints(points: readonly PanePoint[]): PanePoint[] {
  if (points.length === 0) {
    return [];
  }
  const smoothed = meanAroundEachPoint(splitStretches(points));
  smoothed[smoothed.length - 1] = points[points.length - 1];
  return smoothed;
}

/**
 * The points with every stretch long enough to split drawn as equal parts between its two ends, so a long
 * straight stretch shows the smoothing as much as a short one.
 */
function splitStretches(points: readonly PanePoint[]): PanePoint[] {
  const split: PanePoint[] = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    split.push(...stretchParts(points[index - 1], points[index]));
  }
  return split;
}

/**
 * The points one stretch adds: `to` itself, with the parts between its two ends in front of it. A stretch of
 * one part or less adds nothing in between, and the end it runs to is never moved.
 */
function stretchParts(from: PanePoint, to: PanePoint): PanePoint[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const parts = Math.min(MAX_STRETCH_PARTS, Math.floor(length / SMOOTHING_STEP_PX));
  if (parts <= 1) {
    return [to];
  }
  const added: PanePoint[] = [];
  for (let step = 1; step < parts; step += 1) {
    added.push(partEnd(from, to, step / parts));
  }
  added.push(to);
  return added;
}

/** The point `walked` of the way from `from` to `to`, as a fraction of the stretch between them. */
function partEnd(from: PanePoint, to: PanePoint, walked: number): PanePoint {
  return { x: from.x + (to.x - from.x) * walked, y: from.y + (to.y - from.y) * walked };
}

/** Every point of the polyline replaced by the mean of the points around it. */
function meanAroundEachPoint(points: readonly PanePoint[]): PanePoint[] {
  const means: PanePoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    means.push(meanAround(points, index));
  }
  return means;
}

/**
 * The mean of the points up to the reach before and after `index`: for every offset the point that far back
 * and the point that far on are averaged, each index held inside the list so the ends of a stroke keep a
 * mean of as many points as its middle.
 */
function meanAround(points: readonly PanePoint[], index: number): PanePoint {
  const lastIndex = points.length - 1;
  let sumX = 0;
  let sumY = 0;
  for (let offset = 0; offset <= SMOOTHING_REACH; offset += 1) {
    const before = points[Math.max(0, index - offset)];
    const after = points[Math.min(lastIndex, index + offset)];
    sumX += (before.x + after.x) / 2;
    sumY += (before.y + after.y) / 2;
  }
  return { x: sumX / SMOOTHING_TERMS, y: sumY / SMOOTHING_TERMS };
}
