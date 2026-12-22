import type { PaneSegment } from '../geometry/lineGeometry';
import type { TextHorizontalAlign, TextVerticalAlign } from '../geometry/lineSettingsSchemas';
import type { FibLabelSettings } from './fibLevels';

/**
 * Where the Fibonacci time tools stand their levels and their labels, in plain arithmetic: a level's bar
 * is the base bar moved by its coefficient of one unit and rounded to a whole bar, counted in bar slots
 * with the future ones included rather than in time, and its label stands beside the line at the pane's
 * top, middle or bottom, cutting the line while it sits centred on it.
 */

/** The pane's top edge, in pane CSS px, which every time level's line starts from. */
const PANE_TOP_EDGE_Y = 0;

/** How far a time level's label stands clear of its line and of the pane's own edge, in pane CSS px. */
const LABEL_OFFSET_PX = 2;

/** How far a visible line stops short of the label that hides it, in pane CSS px. */
const LABEL_GAP_PAD_PX = 2;

/** The bars one drawing's levels are counted from: the bar level 0 stands on and the bar one unit spans. */
export interface FibTimeMeasure {
  readonly baseBar: number;
  readonly unitBar: number;
}

/** How a Fibonacci time tool measures its levels from the bars its anchors stand on; null while it draws none. */
export type FibTimeMeasureOf = (anchorBars: readonly number[]) => FibTimeMeasure | null;

/** Where one level's label is written and how it is aligned against the point it is written at. */
export interface FibTimeLabelAnchor {
  readonly x: number;
  readonly y: number;
  readonly textAlign: TextHorizontalAlign;
  readonly textBaseline: CanvasTextBaseline;
}

/** Where one level's label sits and the stretches of its line that stay visible around it. */
export interface FibTimeLabelPlacement {
  readonly anchor: FibTimeLabelAnchor;
  readonly lineRuns: readonly PaneSegment[];
}

/** The stretch of a level's line a label hides, from its top row to its bottom row, in pane CSS px. */
interface LineStretch {
  readonly from: number;
  readonly to: number;
}

/** How a label hangs down the pane: the row it is written at, its baseline and the rows its text covers. */
interface VerticalPlacement {
  readonly y: number;
  readonly textBaseline: CanvasTextBaseline;
  readonly top: number;
  readonly bottom: number;
}

/** Where a label stands beside its line, and which end of the text its alignment puts at that point. */
interface HorizontalPlacement {
  readonly x: number;
  readonly textAlign: TextHorizontalAlign;
}

/** The bar one level stands on: the base bar moved by its coefficient of one unit, rounded to a whole bar. */
export function fibTimeLevelBar(coefficient: number, measure: FibTimeMeasure): number {
  return Math.round(measure.baseBar + coefficient * measure.unitBar);
}

/** A Fib time zone's measure: level 0 stands on A's bar and one unit is B's bar minus A's bar. */
export function fibTimeZoneMeasure(anchorBars: readonly number[]): FibTimeMeasure {
  const [barA, barB] = anchorBars;
  return { baseBar: barA, unitBar: barB - barA };
}

/** A trend-based measure: level 0 stands on C's bar, one unit is B's bar minus A's bar, none while they share one. */
export function trendBasedFibTimeMeasure(anchorBars: readonly number[]): FibTimeMeasure | null {
  const [barA, barB, barC] = anchorBars;
  const unitBar = barB - barA;
  return unitBar === 0 ? null : { baseBar: barC, unitBar };
}

/** The vertical line one time level draws: its whole bar, from the pane's top edge down to its bottom. */
export function fibTimeLevelSegment(levelX: number, paneHeight: number): PaneSegment {
  return verticalRunOf(levelX, PANE_TOP_EDGE_Y, paneHeight);
}

/**
 * Where one level's label is written and the stretches of its line that stay visible: the label stands
 * beside the line at the pane's top, middle or bottom, and a label centred on its line cuts that line
 * while the tool's Labels switch is on.
 */
export function fibTimeLabelPlacement(
  levelX: number,
  paneHeight: number,
  labels: FibLabelSettings,
  labelWidth: number,
): FibTimeLabelPlacement {
  const horizontal = horizontalPlacementOf(levelX, labels.hAlign);
  const vertical = verticalPlacementOf(labels.vAlign, paneHeight, labels.fontSize);
  const hidden = hiddenStretchOf(labels, horizontal.textAlign, vertical, labelWidth);
  return {
    anchor: {
      x: horizontal.x,
      y: vertical.y,
      textAlign: horizontal.textAlign,
      textBaseline: vertical.textBaseline,
    },
    lineRuns: lineRunsOf(levelX, paneHeight, hidden),
  };
}

/** Where a label stands against its line: left of it, centred on it or right of it. */
function horizontalPlacementOf(levelX: number, hAlign: TextHorizontalAlign): HorizontalPlacement {
  if (hAlign === 'left') {
    return { x: levelX - LABEL_OFFSET_PX, textAlign: 'right' };
  }
  if (hAlign === 'right') {
    return { x: levelX + LABEL_OFFSET_PX, textAlign: 'left' };
  }
  return { x: levelX, textAlign: 'center' };
}

/** Where a label hangs down the pane: against its top edge, centred in it or against its bottom edge. */
function verticalPlacementOf(vAlign: TextVerticalAlign, paneHeight: number, fontSize: number): VerticalPlacement {
  if (vAlign === 'top') {
    const top = PANE_TOP_EDGE_Y + LABEL_OFFSET_PX;
    return { y: top, textBaseline: 'top', top, bottom: top + fontSize };
  }
  if (vAlign === 'bottom') {
    const bottom = paneHeight - LABEL_OFFSET_PX;
    return { y: bottom, textBaseline: 'bottom', top: bottom - fontSize, bottom };
  }
  const middle = paneHeight / 2;
  return { y: middle, textBaseline: 'middle', top: middle - fontSize / 2, bottom: middle + fontSize / 2 };
}

/** The stretch of its line a label hides, or null while it stands clear of the line or is switched off. */
function hiddenStretchOf(
  labels: FibLabelSettings,
  textAlign: TextHorizontalAlign,
  vertical: VerticalPlacement,
  labelWidth: number,
): LineStretch | null {
  if (!labels.showLabels || textAlign !== 'center' || labelWidth <= 0) {
    return null;
  }
  return { from: vertical.top - LABEL_GAP_PAD_PX, to: vertical.bottom + LABEL_GAP_PAD_PX };
}

/** The stretches of a level's line left visible: the whole pane height, or both sides of its label. */
function lineRunsOf(levelX: number, paneHeight: number, hidden: LineStretch | null): PaneSegment[] {
  if (hidden === null) {
    return [fibTimeLevelSegment(levelX, paneHeight)];
  }
  const runs: PaneSegment[] = [];
  if (hidden.from > PANE_TOP_EDGE_Y) {
    runs.push(verticalRunOf(levelX, PANE_TOP_EDGE_Y, Math.min(hidden.from, paneHeight)));
  }
  if (hidden.to < paneHeight) {
    runs.push(verticalRunOf(levelX, Math.max(hidden.to, PANE_TOP_EDGE_Y), paneHeight));
  }
  return runs;
}

/** One vertical stretch of a level's line, from a row down the pane to another. */
function verticalRunOf(levelX: number, fromY: number, toY: number): PaneSegment {
  return { x1: levelX, y1: fromY, x2: levelX, y2: toY };
}
