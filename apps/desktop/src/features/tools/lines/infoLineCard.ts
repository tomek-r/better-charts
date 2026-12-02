import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { cardRowsOf, paintLineCardAtSeat, paneExtentOf, type LineCardRow, type LineCardSeats } from './lineCard';
import { middlePointOf, type TwoPointLineGeometry } from './lineDecorations';
import { lineMeasureTextsOf, priceChangeRowOf, type LineMeasureSwitches } from './lineMeasures';
import { joinText, pairText } from './lineStats';

/**
 * The card the info line floats beside its segment: three rows of measured facts about the line, each led by
 * a small glyph, in the dark panel TradingView's info line uses. The rows follow the drawing's own switches,
 * so a drawing with every switch off paints no card at all, and the card is placed beside the line's right
 * end, or its left one when the pane ends first, always inside the plot area.
 */

/** The input ids of the switches that pick the card's rows. */
const SHOW_PRICE_RANGE_INPUT_ID = 'showPriceRange';
const SHOW_PERCENT_RANGE_INPUT_ID = 'showPercentRange';
const SHOW_PIPS_RANGE_INPUT_ID = 'showPipsRange';
const SHOW_BARS_RANGE_INPUT_ID = 'showBarsRange';
const SHOW_DATE_RANGE_INPUT_ID = 'showDateRange';
const SHOW_DISTANCE_INPUT_ID = 'showDistance';
const SHOW_ANGLE_INPUT_ID = 'showAngle';

/** The switches the info line's settings offer, in the order the form lists them. */
export const INFO_LINE_TOGGLE_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: SHOW_PRICE_RANGE_INPUT_ID, title: 'Show Price Range', defaultValue: true },
  { kind: 'bool', id: SHOW_PERCENT_RANGE_INPUT_ID, title: 'Show Percent Range', defaultValue: true },
  { kind: 'bool', id: SHOW_PIPS_RANGE_INPUT_ID, title: 'Show Change in Pips', defaultValue: true },
  { kind: 'bool', id: SHOW_BARS_RANGE_INPUT_ID, title: 'Show Bars Range', defaultValue: true },
  { kind: 'bool', id: SHOW_DATE_RANGE_INPUT_ID, title: 'Show Date Range', defaultValue: true },
  { kind: 'bool', id: SHOW_DISTANCE_INPUT_ID, title: 'Show Distance', defaultValue: true },
  { kind: 'bool', id: SHOW_ANGLE_INPUT_ID, title: 'Show Angle', defaultValue: true },
];

/** The switches the card's measures follow: the info line's own, not the Stats options' of the other lines. */
const INFO_LINE_MEASURE_SWITCHES: LineMeasureSwitches = {
  priceRange: SHOW_PRICE_RANGE_INPUT_ID,
  percentRange: SHOW_PERCENT_RANGE_INPUT_ID,
  pipsRange: SHOW_PIPS_RANGE_INPUT_ID,
  barsRange: SHOW_BARS_RANGE_INPUT_ID,
  dateTimeRange: SHOW_DATE_RANGE_INPUT_ID,
  distance: SHOW_DISTANCE_INPUT_ID,
  angle: SHOW_ANGLE_INPUT_ID,
};

/** Paints the info line's card beside its segment, and nothing while every row is switched off. */
export function drawInfoLineCard(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  const rows = rowsOf(context, line);
  if (rows.length === 0) {
    return;
  }
  paintLineCardAtSeat(target.context, paneExtentOf(context.host), rows, infoCardSeatsOf(line));
}

/** The rows the drawing's switches leave on, top to bottom. */
function rowsOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): LineCardRow[] {
  const texts = lineMeasureTextsOf(context, line, INFO_LINE_MEASURE_SWITCHES);
  return cardRowsOf([
    { icon: 'verticalRange', text: priceChangeRowOf(texts) },
    { icon: 'barSpan', text: joinText([pairText(texts.bars, texts.duration), texts.distance]) },
    { icon: 'angle', text: texts.angle },
  ]);
}

/** The card's seats: past the line's right end, level with its middle, or short of its left end instead. */
function infoCardSeatsOf(line: TwoPointLineGeometry): LineCardSeats {
  const middleY = middlePointOf(line).y;
  return [
    { anchor: { x: Math.max(line.p1.x, line.p2.x), y: middleY }, side: 'right', level: 'centred' },
    { anchor: { x: Math.min(line.p1.x, line.p2.x), y: middleY }, side: 'left', level: 'centred' },
  ];
}
