import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import { anchorAtBar, type BarAnchor } from '../../chart/engine/tools/barAnchor';
import { MS_PER_SECOND } from '../../../shared/time/units';
import type { HandledBoundaries } from '../fixedRangeProfile/drawing/handles';
import {
  minuteAlignedWindow,
  type FixedRangeProfileRange,
  type PlacedFixedRangeProfile,
} from '../fixedRangeProfile/fixedRangeProfileRange';
import { SINGLE_PRESS, type ProfileRangeKind } from '../fixedRangeProfile/profileRangeKind';

/**
 * The exclusive end of an anchored profile's open window: the last whole minute of the year 9999.
 * It is never stored; a record carries only the start anchor and reading it restores this end.
 */
export const OPEN_END_MS = Date.UTC(9999, 11, 31, 23, 59);

/** One time-only anchor: the start of the range. */
export const ANCHORED_VOLUME_PROFILE_POINTS: ChartDrawingPointRule = { min: 1, max: 1, anchor: 'time' };

/** An anchored profile has one handle, its start; its end always follows the newest bar. */
const ANCHORED_HANDLED_BOUNDARIES: HandledBoundaries = ['from'];

/** The one anchor of an anchored window: its start. */
export function anchoredVolumeProfilePoints(window: FixedRangeProfileRange): ChartDrawingPoint[] {
  return [{ timeMs: window.fromMs, price: null }];
}

/** The window a stored anchor names: from that start to the open end; undefined when it names no anchor. */
export function readAnchoredVolumeProfileWindow(
  points: readonly ChartDrawingPoint[],
): FixedRangeProfileRange | undefined {
  const anchor = points.length === 1 ? points[0] : undefined;
  if (anchor === undefined || anchor.price !== null || anchor.timeMs === null) {
    return undefined;
  }
  if (anchor.timeMs >= OPEN_END_MS) {
    return undefined;
  }
  // Older drawings may carry seconds: they load on whole minutes, and the next save stores them so.
  const window = minuteAlignedWindow({ fromMs: anchor.timeMs, endMs: OPEN_END_MS });
  return window.endMs === OPEN_END_MS ? window : undefined;
}

/**
 * The anchored window a press commits: the start of the pressed bar, never past the newest loaded
 * bar, and the open end. Null while no bar is loaded or when the press did not name one anchor.
 */
function anchoredVolumeProfilePlacementRange(
  barSeries: TimeModel,
  anchors: readonly BarAnchor[],
): PlacedFixedRangeProfile | null {
  const { bars } = barSeries;
  if (bars.length === 0 || anchors.length !== 1) {
    return null;
  }
  const [pressed] = anchors;
  const start = anchorAtBar(barSeries, Math.min(pressed.index, bars.length - 1));
  const newest = anchorAtBar(barSeries, bars.length - 1);
  const window = minuteAlignedWindow({ fromMs: start.timeMs, endMs: OPEN_END_MS });
  return { ...window, lastSlotOpenMs: newest.timeMs };
}

/** The anchored right edge is always the newest loaded bar's open; it moves with every new bar. */
function anchoredVolumeProfileRightEdgeSlotOpenMs(barSeries: TimeModel): number | undefined {
  const newest = barSeries.bars.at(-1);
  return newest === undefined ? undefined : newest.time * MS_PER_SECOND;
}

/** The anchored Volume Profile kind: one stored start anchor and an end that follows the newest bar. */
export const anchoredVolumeProfileKind: ProfileRangeKind = {
  points: ANCHORED_VOLUME_PROFILE_POINTS,
  readWindow: readAnchoredVolumeProfileWindow,
  windowPoints: anchoredVolumeProfilePoints,
  placeRange: anchoredVolumeProfilePlacementRange,
  rightEdgeSlotOpenMs: anchoredVolumeProfileRightEdgeSlotOpenMs,
  handledBoundaries: ANCHORED_HANDLED_BOUNDARIES,
  pressesToPlace: SINGLE_PRESS,
};
