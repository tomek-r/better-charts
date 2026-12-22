import { withMinusSign } from '../../../shared/format';
import { MS_PER_SECOND, SECONDS_PER_DAY, SECONDS_PER_HOUR, SECONDS_PER_MINUTE } from '../../../shared/time/units';

/**
 * The pane-space geometry the line drawings share: clipping a line to the plot area, measuring how far
 * the pointer is from one, telling whether a point lies inside a closed shape, and naming a slope and a
 * time span. Everything is in pane CSS px, where x grows right and y grows down.
 */

/** How far from a line a pointer still counts as on it, in pane CSS px. */
export const HIT_TOLERANCE_PX = 6;

/** A point in pane CSS px, where x grows right and y grows down. */
export interface PanePoint {
  readonly x: number;
  readonly y: number;
}

/** One segment in pane CSS px: the shape the clipper returns and the painters take. */
export interface PaneSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/** The pane's extent in CSS px. */
export interface PaneSize {
  readonly width: number;
  readonly height: number;
}

const DEGREES_PER_RADIAN = 180 / Math.PI;

/**
 * The part of the segment (x1, y1)–(x2, y2) that lies in the plot area, or null when none of it does.
 * Extend Left and Extend Right stretch the line along itself before it is clipped: Extend Left reaches
 * past the end with the smaller x, Extend Right past the end with the larger x, and both reach the whole
 * line. A vertical segment (both x equal) cannot be extended sideways, so it stays the segment.
 *
 * Null also answers coordinates the chart cannot place (an off-scale price is NaN), so a caller never
 * strokes a path of NaN.
 */
export function clipLineToRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: { width: number; height: number },
  extendLeft: boolean,
  extendRight: boolean,
): { x1: number; y1: number; x2: number; y2: number } | null {
  if (![x1, y1, x2, y2, rect.width, rect.height].every(Number.isFinite)) {
    return null;
  }
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) {
    const inside = x1 >= 0 && x1 <= rect.width && y1 >= 0 && y1 <= rect.height;
    return inside ? { x1, y1, x2, y2 } : null;
  }
  const range = parameterRange(x1, x2, extendLeft, extendRight);
  const clipped = clipParameterRange(x1, y1, dx, dy, rect, range);
  if (clipped === null) {
    return null;
  }
  return {
    x1: x1 + clipped.from * dx,
    y1: y1 + clipped.from * dy,
    x2: x1 + clipped.to * dx,
    y2: y1 + clipped.to * dy,
  };
}

/**
 * TradingView's Extend Left reaches past the first anchor and Extend Right past the second, whichever
 * side of the pane each anchor sits on; this turns the two reaches into the pane sides the clipper takes.
 */
export function paneSidesReach(
  firstX: number,
  secondX: number,
  pastFirst: boolean,
  pastSecond: boolean,
): { readonly extendLeft: boolean; readonly extendRight: boolean } {
  return firstX <= secondX
    ? { extendLeft: pastFirst, extendRight: pastSecond }
    : { extendLeft: pastSecond, extendRight: pastFirst };
}

/**
 * The point of the line through (`x1`, `y1`)–(`x2`, `y2`) at a pane x: the same line `clipLineToRect`
 * extends and clips, evaluated at one place along it. Null while the coordinates name no point or the
 * line is vertical, which has no y at any x.
 */
export function pointAtX(line: PaneSegment, x: number): PanePoint | null {
  const span = line.x2 - line.x1;
  if (![line.y1, line.y2, span, x].every(Number.isFinite) || span === 0) {
    return null;
  }
  return { x, y: line.y1 + ((x - line.x1) / span) * (line.y2 - line.y1) };
}

/**
 * The polygon between two lines over one x-range: each line's point at both ends, in the order that
 * closes without crossing. Empty while either line is vertical or names no point, so a caller never
 * fills a shape the pane cannot place.
 */
export function polygonBetweenLines(first: PaneSegment, second: PaneSegment, fromX: number, toX: number): PanePoint[] {
  const firstFrom = pointAtX(first, fromX);
  const firstTo = pointAtX(first, toX);
  const secondTo = pointAtX(second, toX);
  const secondFrom = pointAtX(second, fromX);
  if (firstFrom === null || firstTo === null || secondTo === null || secondFrom === null) {
    return [];
  }
  return [firstFrom, firstTo, secondTo, secondFrom];
}

/** How far the point (px, py) is from the segment (x1, y1)–(x2, y2), in pane CSS px. */
export function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  return distanceWithin(px, py, x1, y1, x2, y2, 0, 1);
}

/**
 * How far the point (px, py) is from the line through (x1, y1) and (x2, y2), in pane CSS px, with the
 * same extension rules as `clipLineToRect`: an end the line is not extended past still ends there.
 */
export function distanceToLine(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  extendLeft: boolean,
  extendRight: boolean,
): number {
  const range = parameterRange(x1, x2, extendLeft, extendRight);
  return distanceWithin(px, py, x1, y1, x2, y2, range.from, range.to);
}

/** Whether the point lies within the hit tolerance of a segment. */
export function nearSegment(x: number, y: number, segment: PaneSegment): boolean {
  return distanceToSegment(x, y, segment.x1, segment.y1, segment.x2, segment.y2) <= HIT_TOLERANCE_PX;
}

/** Whether the point lies within the hit tolerance of the line drawn through a list of points. */
export function nearPolyline(x: number, y: number, points: readonly PanePoint[]): boolean {
  const [first, ...rest] = points;
  if (first === undefined) {
    return false;
  }
  if (rest.length === 0) {
    return nearSegment(x, y, segmentBetween(first, first));
  }
  let from = first;
  for (const to of rest) {
    if (nearSegment(x, y, segmentBetween(from, to))) {
      return true;
    }
    from = to;
  }
  return false;
}

/** The segment between two neighbouring points of a line. */
function segmentBetween(from: PanePoint, to: PanePoint): PaneSegment {
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
}

/** Whether the point lies within the hit tolerance of a line, along the reach its ends have. */
export function nearLine(
  x: number,
  y: number,
  segment: PaneSegment,
  extendLeft: boolean,
  extendRight: boolean,
): boolean {
  return (
    distanceToLine(x, y, segment.x1, segment.y1, segment.x2, segment.y2, extendLeft, extendRight) <= HIT_TOLERANCE_PX
  );
}

/**
 * How far the point is from the line through the two ends, measured only along the stretch of its
 * parameter t between `from` and `to`: the whole line for a segment, further out where an end is
 * extended. Two ends that coincide name no line, so the point's own distance from them is the answer.
 */
function distanceWithin(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  from: number,
  to: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  const reach = ((px - x1) * dx + (py - y1) * dy) / lengthSquared;
  return distanceAt(px, py, x1, y1, dx, dy, clamp(reach, from, to));
}

/**
 * Whether the point lies inside the polygon, by the even-odd rule: a ray to the right crosses its edges
 * an odd number of times. Fewer than three vertices enclose nothing.
 */
export function pointInPolygon(px: number, py: number, vertices: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let index = 0; index < vertices.length; index += 1) {
    const from = vertices[index];
    const to = vertices[(index + 1) % vertices.length];
    if (crossesRight(px, py, from, to)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * The angle of the segment in degrees, measured the way the pane shows it: 0° points right along the
 * horizontal, +90° up and −90° down, within (−180, 180]. Pane y grows downward, so the sign is the
 * direction the user sees rather than the raw screen slope.
 */
export function screenAngleDegrees(x1: number, y1: number, x2: number, y2: number): number {
  return Math.atan2(y1 - y2, x2 - x1) * DEGREES_PER_RADIAN;
}

/**
 * The same angle as the user reads it: to two decimals, with the typographic minus a negative slope is
 * written with. The arc and the degree label of the Trend angle tool are both read from this one rule.
 */
export function formatAngleDegrees(x1: number, y1: number, x2: number, y2: number): string {
  return `${withMinusSign(screenAngleDegrees(x1, y1, x2, y2).toFixed(2))}°`;
}

/**
 * A span as the user reads it, in at most two units: `1d 2h`, `3h 15m`, `12m 30s`, `8s`. A span under
 * a second rounds to the nearest second; a negative span keeps its sign, and a span that is not a
 * number has no text at all.
 */
export function formatDuration(deltaMs: number): string {
  if (!Number.isFinite(deltaMs)) {
    return '';
  }
  const sign = deltaMs < 0 ? '-' : '';
  const totalSeconds = Math.round(Math.abs(deltaMs) / MS_PER_SECOND);
  const days = Math.floor(totalSeconds / SECONDS_PER_DAY);
  const hours = Math.floor((totalSeconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const minutes = Math.floor((totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  if (days > 0) {
    return `${sign}${unitPair(days, 'd', hours, 'h')}`;
  }
  if (hours > 0) {
    return `${sign}${unitPair(hours, 'h', minutes, 'm')}`;
  }
  if (minutes > 0) {
    return `${sign}${unitPair(minutes, 'm', seconds, 's')}`;
  }
  return `${sign}${seconds}s`;
}

/** One unit and, when the span holds one, the next smaller unit after it. */
function unitPair(large: number, largeUnit: string, small: number, smallUnit: string): string {
  return small === 0 ? `${large}${largeUnit}` : `${large}${largeUnit} ${small}${smallUnit}`;
}

/**
 * The stretch of the line P1 + t·(P2 − P1) the extension flags allow: the segment is [0, 1], and an
 * extension reaches past the end with the smaller x (left) or the larger one (right).
 */
function parameterRange(
  x1: number,
  x2: number,
  extendLeft: boolean,
  extendRight: boolean,
): { from: number; to: number } {
  if (x1 < x2) {
    return { from: extendLeft ? -Infinity : 0, to: extendRight ? Infinity : 1 };
  }
  if (x1 > x2) {
    return { from: extendRight ? -Infinity : 0, to: extendLeft ? Infinity : 1 };
  }
  return { from: 0, to: 1 };
}

/** Liang–Barsky: narrows the allowed parameter range to the part of the line inside the plot area. */
function clipParameterRange(
  x1: number,
  y1: number,
  dx: number,
  dy: number,
  rect: { width: number; height: number },
  range: { from: number; to: number },
): { from: number; to: number } | null {
  const edges = [
    // Left, right, top and bottom of the plot area, each as the clipping test's `p` and `q`: a line
    // parallel to an edge (p === 0) is wholly inside it or wholly outside, any other crosses at q / p.
    { p: -dx, q: x1 },
    { p: dx, q: rect.width - x1 },
    { p: -dy, q: y1 },
    { p: dy, q: rect.height - y1 },
  ];
  let { from, to } = range;
  for (const { p, q } of edges) {
    if (p === 0) {
      if (q < 0) {
        return null;
      }
      continue;
    }
    const crossing = q / p;
    if (p < 0) {
      from = Math.max(from, crossing);
    } else {
      to = Math.min(to, crossing);
    }
    if (from > to) {
      return null;
    }
  }
  return { from, to };
}

/** The distance from the point to the line's own point at parameter `t`. */
function distanceAt(px: number, py: number, x1: number, y1: number, dx: number, dy: number, t: number): number {
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Whether the ray from the point towards growing x crosses the edge, which must not be horizontal. */
function crossesRight(px: number, py: number, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  if (from.y > py === to.y > py) {
    return false;
  }
  const crossingX = ((to.x - from.x) * (py - from.y)) / (to.y - from.y) + from.x;
  return px < crossingX;
}

/** `value` held between `min` and `max`. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
