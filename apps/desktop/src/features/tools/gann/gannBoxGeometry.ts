import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { FibBoxBand, FibBoxLine, PlacedPriceLevel, PlacedTimeLevel } from '../fibonacci/fibBoxLevels';
import {
  fibFanBoxOf,
  fibFanPriceGridLine,
  fibFanTimeGridLine,
  type FibFanAnchorPoints,
  type FibFanBox,
} from '../fibonacci/fibFanGeometry';
import type { PanePoint, PaneSegment } from '../geometry/lineGeometry';

/**
 * The geometry of the Gann box: the lines its shown levels run across the box of A and B, the stretch
 * between two neighbouring shown levels that a background shades, and the angle lines every level draws
 * from the corners of that box.
 */

/** Every line inside the box of A and B: one across it per shown price level, one down it per shown time level. */
export function gannBoxLevelLinesOf(
  anchors: FibFanAnchorPoints,
  priceLevels: readonly PlacedPriceLevel[],
  timeLevels: readonly PlacedTimeLevel[],
): FibBoxLine[] {
  return [
    ...priceLevels.map((level) => ({ segment: fibFanPriceGridLine(anchors, level.y), color: level.color })),
    ...timeLevels.map((level) => ({ segment: fibFanTimeGridLine(anchors, level.x), color: level.color })),
  ];
}

/** The shaded stretches between neighbouring shown price levels, each in the later level's colour. */
export function gannBoxPriceBands(
  anchors: FibFanAnchorPoints,
  levels: readonly PlacedPriceLevel[],
  opacityPercent: number,
): FibBoxBand[] {
  const box = fibFanBoxOf(anchors);
  return bandsOf(levels, opacityPercent, (first, second) =>
    rectPolygon(box.left, Math.min(first.y, second.y), box.right, Math.max(first.y, second.y)),
  );
}

/** The shaded stretches between neighbouring shown time levels, each in the later level's colour. */
export function gannBoxTimeBands(
  anchors: FibFanAnchorPoints,
  levels: readonly PlacedTimeLevel[],
  opacityPercent: number,
): FibBoxBand[] {
  const box = fibFanBoxOf(anchors);
  return bandsOf(levels, opacityPercent, (first, second) =>
    rectPolygon(Math.min(first.x, second.x), box.top, Math.max(first.x, second.x), box.bottom),
  );
}

/** The stretch between each two neighbouring levels of one set, in the later level's colour at the opacity. */
function bandsOf<Level extends { readonly color: string }>(
  levels: readonly Level[],
  opacityPercent: number,
  polygonBetween: (first: Level, second: Level) => readonly PanePoint[],
): FibBoxBand[] {
  if (opacityPercent <= 0) {
    return [];
  }
  return levels.slice(1).map((second, index) => ({
    polygon: polygonBetween(levels[index], second),
    color: withOpacityPercent(second.color, opacityPercent),
  }));
}

/** The four corners of a rectangle, in the order a fill closes its outline. */
function rectPolygon(left: number, top: number, right: number, bottom: number): readonly PanePoint[] {
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

/**
 * The four angle lines one time level draws: from each of the box's bottom corners to the level's column
 * on the top edge, and from each of its top corners to that column on the bottom edge.
 */
export function gannBoxTimeAngles(box: FibFanBox, levelX: number): readonly PaneSegment[] {
  return [
    { x1: box.left, y1: box.bottom, x2: levelX, y2: box.top },
    { x1: box.right, y1: box.bottom, x2: levelX, y2: box.top },
    { x1: box.left, y1: box.top, x2: levelX, y2: box.bottom },
    { x1: box.right, y1: box.top, x2: levelX, y2: box.bottom },
  ];
}

/**
 * The four angle lines one price level draws: from each of the box's left corners to the level's row on
 * the right edge, and from each of its right corners to that row on the left edge.
 */
export function gannBoxPriceAngles(box: FibFanBox, levelY: number): readonly PaneSegment[] {
  return [
    { x1: box.left, y1: box.top, x2: box.right, y2: levelY },
    { x1: box.left, y1: box.bottom, x2: box.right, y2: levelY },
    { x1: box.right, y1: box.top, x2: box.left, y2: levelY },
    { x1: box.right, y1: box.bottom, x2: box.left, y2: levelY },
  ];
}

/** Every angle line of one box: those of every time level, then those of every price level, hidden ones too. */
export function gannBoxAngles(
  box: FibFanBox,
  priceLevels: readonly PlacedPriceLevel[],
  timeLevels: readonly PlacedTimeLevel[],
): PaneSegment[] {
  return [
    ...timeLevels.flatMap((level) => gannBoxTimeAngles(box, level.x)),
    ...priceLevels.flatMap((level) => gannBoxPriceAngles(box, level.y)),
  ];
}
