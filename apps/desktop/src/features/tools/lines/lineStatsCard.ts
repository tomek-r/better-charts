import type { PanePoint } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { cardRowsOf, paintLineCardAtSeat, paneExtentOf, type LineCardRow, type LineCardSeat } from './lineCard';
import { middlePointOf, type TwoPointLineGeometry } from './lineDecorations';
import { lineMeasureTextsOf, priceChangeRowOf, type LineMeasureSwitches } from './lineMeasures';
import {
  ALWAYS_SHOW_STATS_INPUT_ID,
  readStatsPosition,
  readSwitch,
  STATS_ANGLE_INPUT_ID,
  STATS_BARS_RANGE_INPUT_ID,
  STATS_DATE_TIME_RANGE_INPUT_ID,
  STATS_DISTANCE_INPUT_ID,
  STATS_PERCENT_RANGE_INPUT_ID,
  STATS_PRICE_RANGE_INPUT_ID,
  STATS_TICKS_RANGE_INPUT_ID,
  type StatsPosition,
} from './lineSettings';
import { pairText } from './lineStats';

/**
 * The stats card a line drawn between two points floats beside itself: the measures its Stats switches leave
 * on, in TradingView's order, in the info line's own card. The card stands beside the anchor its Stats position
 * names, or over the line's midpoint, so it never hides the point it reads; it shows while the drawing is
 * selected, or always while Always show stats is on, and never in a placement preview. The trend line, the ray
 * and the extended line fill the card with their Stats measures; the info line fills it with its own rows and
 * asks for the same seat.
 */

/** The Stats switches a drawing's card follows, one id per measure: the ids TradingView's Stats options store. */
export const STATS_MEASURE_SWITCHES: LineMeasureSwitches = {
  priceRange: STATS_PRICE_RANGE_INPUT_ID,
  percentRange: STATS_PERCENT_RANGE_INPUT_ID,
  ticksRange: STATS_TICKS_RANGE_INPUT_ID,
  barsRange: STATS_BARS_RANGE_INPUT_ID,
  dateTimeRange: STATS_DATE_TIME_RANGE_INPUT_ID,
  distance: STATS_DISTANCE_INPUT_ID,
  angle: STATS_ANGLE_INPUT_ID,
};

/** Paints the drawing's stats card, and nothing while no measure is switched on. */
export function drawLineStatsCard(
  paint: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  paintStatsCard(paint, context, line, statsRowsOf(context, line));
}

/**
 * Paints a card of these rows where the drawing's Stats position puts it, and nothing while the drawing hides
 * its stats or none of the rows carries text.
 */
export function paintStatsCard(
  paint: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
  rows: readonly LineCardRow[],
): void {
  if (!showsStats(context) || rows.length === 0) {
    return;
  }
  paintLineCardAtSeat(paint, paneExtentOf(context.host), rows, [statsCardSeatOf(context, line)]);
}

/**
 * Whether the drawing's stats paint: never in a placement preview, and only while the drawing is selected
 * unless Always show stats is on. A drawing's paint context carries no hover state, so hover alone shows none.
 */
function showsStats(context: GeometricDrawingContext): boolean {
  return !context.isPreview && (context.selected || readSwitch(context.settings, ALWAYS_SHOW_STATS_INPUT_ID));
}

/** The card's rows in TradingView's order: the price change, the span, the distance, then the angle. */
function statsRowsOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): LineCardRow[] {
  const texts = lineMeasureTextsOf(context, line, STATS_MEASURE_SWITCHES);
  return cardRowsOf([
    { icon: 'verticalRange', text: priceChangeRowOf(texts) },
    { icon: 'barSpan', text: pairText(texts.bars, texts.duration) },
    { icon: 'distance', text: texts.distance },
    { icon: 'angle', text: texts.angle },
  ]);
}

/** The card's one seat: beside the anchor its Stats position names, and over the midpoint when centred. */
function statsCardSeatOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): LineCardSeat {
  const position = readStatsPosition(context.settings);
  const level = position === 'center' ? 'above' : 'centred';
  return { anchor: statsAnchorOf(line, position), side: position, level };
}

/** The point the card names: the anchor further right, the one further left, or the line's midpoint. */
function statsAnchorOf(line: TwoPointLineGeometry, position: StatsPosition): PanePoint {
  if (position === 'center') {
    return middlePointOf(line);
  }
  const anchorX = position === 'right' ? Math.max(line.p1.x, line.p2.x) : Math.min(line.p1.x, line.p2.x);
  return { x: anchorX, y: (line.p1.y + line.p2.y) / 2 };
}
