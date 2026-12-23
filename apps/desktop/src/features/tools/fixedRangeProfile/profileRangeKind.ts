import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { BarAnchor } from '../../chart/engine/tools/barAnchor';
import type { ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { HandledBoundaries } from './drawing/handles';
import {
  FIXED_RANGE_PROFILE_POINTS,
  fixedRangeProfilePoints,
  readFixedRangeProfilePoints,
} from './drawing/fixedRangeProfilePoints';
import {
  lastSlotOpenBefore,
  spanBetweenAnchors,
  type FixedRangeProfileRange,
  type PlacedFixedRangeProfile,
} from './fixedRangeProfileRange';

/** How many presses place one range: a single press runs to the newest bar, two presses span both pressed bars. */
export type PressesToPlace = 1 | 2;

/** A kind whose one press picks the start and whose end is always the newest bar. */
export const SINGLE_PRESS: PressesToPlace = 1;

/**
 * What a profile tool's kind decides: how its ranges are placed, stored and read back, which slot the right
 * edge of a range sits on for the bars loaded now, which boundaries the user drags, and how many presses
 * place one. Everything else — the drawing, its settings, its overlay and its requests — is shared.
 */
export interface ProfileRangeKind {
  /** The anchors a stored record carries: how many, and in which dimension. */
  readonly points: ChartDrawingPointRule;
  /** The window a stored anchor list names, undefined when it names no window. */
  readWindow(points: readonly ChartDrawingPoint[]): FixedRangeProfileRange | undefined;
  /** The anchors that store a window. */
  windowPoints(window: FixedRangeProfileRange): ChartDrawingPoint[];
  /** The range a completed placement commits from its pressed anchors, or null when it names no window. */
  placeRange(barSeries: TimeModel, anchors: readonly BarAnchor[]): PlacedFixedRangeProfile | null;
  /**
   * Open time of the slot the right edge of a window sits on, for the bars loaded now, from the window and
   * the slot kept at placement; undefined while no loaded bar reaches it.
   */
  rightEdgeSlotOpenMs(
    barSeries: TimeModel,
    window: FixedRangeProfileRange,
    keptSlotOpenMs: number | undefined,
  ): number | undefined;
  /** The boundaries of a range that have a handle, and therefore the ones a drag moves. */
  readonly handledBoundaries: HandledBoundaries;
  /** How many presses place one drawing. */
  readonly pressesToPlace: PressesToPlace;
}

/** A fixed range has a handle on both edges of its window: the user drags its start and its end. */
const FIXED_RANGE_HANDLED_BOUNDARIES: HandledBoundaries = ['from', 'end'];
/** A fixed range is placed by two presses: its start and its end. */
const FIXED_RANGE_PRESSES_TO_PLACE: PressesToPlace = 2;

/** The window between a fixed range's two pressed anchors. */
function fixedRangePlacementRange(barSeries: TimeModel, anchors: readonly BarAnchor[]): PlacedFixedRangeProfile | null {
  if (barSeries.bars.length === 0 || anchors.length !== 2) {
    return null;
  }
  const [first, second] = anchors;
  return spanBetweenAnchors(barSeries, first, second);
}

/** The open time of the slot that holds the last instant of a fixed range. */
function fixedRangeRightEdgeSlotOpenMs(
  barSeries: TimeModel,
  window: FixedRangeProfileRange,
  keptSlotOpenMs: number | undefined,
): number | undefined {
  return keptSlotOpenMs ?? lastSlotOpenBefore(barSeries, window.endMs);
}

/** The Fixed Range Volume Profile kind: two stored anchors, both edges placed and dragged by the user. */
export const fixedRangeKind: ProfileRangeKind = {
  points: FIXED_RANGE_PROFILE_POINTS,
  readWindow: readFixedRangeProfilePoints,
  windowPoints: fixedRangeProfilePoints,
  placeRange: fixedRangePlacementRange,
  rightEdgeSlotOpenMs: fixedRangeRightEdgeSlotOpenMs,
  handledBoundaries: FIXED_RANGE_HANDLED_BOUNDARIES,
  pressesToPlace: FIXED_RANGE_PRESSES_TO_PLACE,
};
