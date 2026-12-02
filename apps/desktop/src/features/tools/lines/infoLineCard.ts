import { quoteDigits } from '../../../shared/format';
import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import { fractionalSlotOf } from '../geometry/anchorPoint';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import type { PanePoint, TwoPointLineGeometry } from './linePluginFactory';
import { readSwitch } from './lineSettings';
import {
  angleText,
  distanceText,
  durationText,
  joinText,
  pairText,
  percentText,
  pipsText,
  priceChangeText,
} from './lineStats';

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

/** The card's own colours, which are TradingView's info-line panel: a near-black blue over the bars. */
const CARD_BACKGROUND = 'rgba(30, 34, 45, 0.92)';
const CARD_BORDER = 'rgba(255, 255, 255, 0.12)';
const CARD_TEXT_COLOR = palette.text;
const CARD_ICON_COLOR = palette.mutedStrong;

/** The card's box: its corner radius, its border, its padding and the height and glyph size of one row. */
const CARD_RADIUS = 6;
const CARD_BORDER_WIDTH = 1;
const CARD_PADDING = 8;
const CARD_ROW_HEIGHT = 16;
const CARD_ICON_SIZE = 12;
const CARD_ICON_STROKE = 1;
const CARD_ICON_GAP = 6;
const CARD_FONT = '11px system-ui, sans-serif';

/** How far the card stands from the line, and from the pane's edges. */
const CARD_GAP = 12;
const CARD_EDGE = 4;

/** The decimals a price reads with while the app's quote has not arrived yet. */
const DEFAULT_PRICE_DIGITS = 2;

/** The glyph a row leads with. */
type InfoCardIcon = 'verticalRange' | 'barSpan' | 'angle';

/** One row of the card: the glyph it leads with and the text it carries. */
interface InfoCardRow {
  readonly icon: InfoCardIcon;
  readonly text: string;
}

/** Where the card stands and what it says, in pane CSS px. */
interface InfoCard {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly InfoCardRow[];
}

/** The two instants the line spans. */
interface TimeSpan {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The price change between the line's anchors, with the price it started from and the decimals it reads in. */
interface PriceChange {
  readonly price: number;
  readonly fromPrice: number;
  readonly quoteDigits: number | undefined;
}

/** Paints the info line's card beside its segment, and nothing while every row is switched off. */
export function drawInfoLineCard(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  const paint = target.context;
  const card = infoCardOf(paint, context, line);
  if (card === null) {
    return;
  }
  paintCardBody(paint, card);
  paintCardRows(paint, card);
}

/** The card's box and rows, or null while every switch is off. */
function infoCardOf(
  paint: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): InfoCard | null {
  const rows = rowsOf(context, line);
  if (rows.length === 0) {
    return null;
  }
  const width = Math.ceil(widestRowWidth(paint, rows)) + CARD_ICON_SIZE + CARD_ICON_GAP + CARD_PADDING * 2;
  const height = rows.length * CARD_ROW_HEIGHT + CARD_PADDING * 2;
  const pane = context.host.geometry.viewport().chartRect;
  return { ...placeCard(pane, line, width, height), rows };
}

/** The rows the drawing's switches leave on, top to bottom. */
function rowsOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): InfoCardRow[] {
  const rows: InfoCardRow[] = [];
  const range = rangeRowOf(context);
  if (range !== '') {
    rows.push({ icon: 'verticalRange', text: range });
  }
  const span = spanRowOf(context, line);
  if (span !== '') {
    rows.push({ icon: 'barSpan', text: span });
  }
  if (readSwitch(context.settings, SHOW_ANGLE_INPUT_ID)) {
    rows.push({ icon: 'angle', text: angleText(line.p1, line.p2) });
  }
  return rows;
}

/** The first row: the price change, its percentage, and how many pips it is when the quote is known. */
function rangeRowOf(context: GeometricDrawingContext): string {
  const change = priceChangeOf(context);
  if (change === null) {
    return '';
  }
  const range = pairText(priceTextOf(context, change), percentTextOf(context, change));
  return joinText([range, pipsTextOf(context, change)]);
}

/** The price change the line spans, and the decimals the pane's quotes read in. */
function priceChangeOf(context: GeometricDrawingContext): PriceChange | null {
  const [first, second] = context.anchors;
  if (first === undefined || second === undefined || !('price' in first) || !('price' in second)) {
    return null;
  }
  return { price: second.price - first.price, fromPrice: first.price, quoteDigits: quoteDigitsOf(context.host) };
}

/** The decimals the app's own quote presentation implies, if a quote has arrived. */
function quoteDigitsOf(host: ChartToolHost): number | undefined {
  const quote = host.currentMarket.quote();
  return quote === undefined ? undefined : quoteDigits(quote.bid, quote.ask);
}

/** The price part of the first row, with the sign the user reads, and nothing while its switch is off. */
function priceTextOf(context: GeometricDrawingContext, change: PriceChange): string {
  if (!readSwitch(context.settings, SHOW_PRICE_RANGE_INPUT_ID)) {
    return '';
  }
  return priceChangeText(change.price, change.quoteDigits ?? DEFAULT_PRICE_DIGITS);
}

/** The percentage part of the first row, and nothing while its switch is off or the first price is zero. */
function percentTextOf(context: GeometricDrawingContext, change: PriceChange): string {
  if (!readSwitch(context.settings, SHOW_PERCENT_RANGE_INPUT_ID)) {
    return '';
  }
  return percentText(change.price, change.fromPrice);
}

/** The pips part of the first row, and nothing while its switch is off or the quote's decimals are unknown. */
function pipsTextOf(context: GeometricDrawingContext, change: PriceChange): string {
  const digits = change.quoteDigits;
  if (!readSwitch(context.settings, SHOW_PIPS_RANGE_INPUT_ID) || digits === undefined) {
    return '';
  }
  return pipsText(change.price, digits);
}

/** The second row: how many bars the line spans, over how long, and how far apart its ends are on the pane. */
function spanRowOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): string {
  const span = timeSpanOf(context);
  const bars = span === undefined ? '' : pairText(barsTextOf(context, span), durationTextOf(context.settings, span));
  return joinText([bars, distanceTextOf(context.settings, line)]);
}

/** The two instants the line spans, or undefined while its anchors do not both hold one. */
function timeSpanOf(context: GeometricDrawingContext): TimeSpan | undefined {
  const [first, second] = context.anchors;
  if (first === undefined || second === undefined || !('timeMs' in first) || !('timeMs' in second)) {
    return undefined;
  }
  return { fromMs: first.timeMs, toMs: second.timeMs };
}

/** How many bars the line spans: the slots between its anchors, and nothing while the bars cannot place them. */
function barsTextOf(context: GeometricDrawingContext, span: TimeSpan): string {
  if (!readSwitch(context.settings, SHOW_BARS_RANGE_INPUT_ID)) {
    return '';
  }
  const from = fractionalSlotOf(context.host.barSeries, span.fromMs);
  const to = fractionalSlotOf(context.host.barSeries, span.toMs);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return '';
  }
  return `${Math.round(Math.abs(to - from))} bars`;
}

/** How long the line spans, in the duration text the chart's own labels use. */
function durationTextOf(settings: SettingValues, span: TimeSpan): string {
  return readSwitch(settings, SHOW_DATE_RANGE_INPUT_ID) ? durationText(span.toMs - span.fromMs) : '';
}

/** How far apart the line's ends are on the pane, in whole CSS px. */
function distanceTextOf(settings: SettingValues, { p1, p2 }: TwoPointLineGeometry): string {
  return readSwitch(settings, SHOW_DISTANCE_INPUT_ID) ? distanceText(p1, p2) : '';
}

/** How wide the widest row's text is, in the card's own font. */
function widestRowWidth(paint: CanvasRenderingContext2D, rows: readonly InfoCardRow[]): number {
  paint.save();
  paint.font = CARD_FONT;
  const widest = Math.max(...rows.map((row) => paint.measureText(row.text).width));
  paint.restore();
  return widest;
}

/** Where the card stands: beside the line's right end, or its left one when the pane ends first. */
function placeCard(
  pane: { readonly width: number; readonly height: number },
  line: TwoPointLineGeometry,
  width: number,
  height: number,
): Omit<InfoCard, 'rows'> {
  const right = Math.max(line.p1.x, line.p2.x) + CARD_GAP;
  const left = Math.min(line.p1.x, line.p2.x) - CARD_GAP - width;
  const x = right + width <= pane.width - CARD_EDGE ? right : left;
  const middleY = (line.p1.y + line.p2.y) / 2;
  return {
    x: heldBetween(x, CARD_EDGE, pane.width - width - CARD_EDGE),
    y: heldBetween(middleY - height / 2, CARD_EDGE, pane.height - height - CARD_EDGE),
    width,
    height,
  };
}

/** A value held inside the bounds, and at the near one when they leave no room at all. */
function heldBetween(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

/** The card's dark box and its one-pixel border. */
function paintCardBody(paint: CanvasRenderingContext2D, card: InfoCard): void {
  paint.save();
  paint.beginPath();
  paint.roundRect(card.x, card.y, card.width, card.height, CARD_RADIUS);
  paint.fillStyle = CARD_BACKGROUND;
  paint.fill();
  paint.strokeStyle = CARD_BORDER;
  paint.lineWidth = CARD_BORDER_WIDTH;
  paint.stroke();
  paint.restore();
}

/** The card's rows: each one's glyph at the left of the padding, then its text. */
function paintCardRows(paint: CanvasRenderingContext2D, card: InfoCard): void {
  paint.save();
  paint.font = CARD_FONT;
  paint.textBaseline = 'middle';
  paint.fillStyle = CARD_TEXT_COLOR;
  card.rows.forEach((row, index) => {
    const top = card.y + CARD_PADDING + index * CARD_ROW_HEIGHT;
    paintCardIcon(paint, row.icon, { x: card.x + CARD_PADDING, y: top + (CARD_ROW_HEIGHT - CARD_ICON_SIZE) / 2 });
    paint.fillText(row.text, card.x + CARD_PADDING + CARD_ICON_SIZE + CARD_ICON_GAP, top + CARD_ROW_HEIGHT / 2);
  });
  paint.restore();
}

/** One row's glyph, drawn in its own colour at the top-left of its box. */
function paintCardIcon(paint: CanvasRenderingContext2D, icon: InfoCardIcon, at: PanePoint): void {
  paint.save();
  paint.translate(at.x, at.y);
  paint.strokeStyle = CARD_ICON_COLOR;
  paint.lineWidth = CARD_ICON_STROKE;
  paint.lineCap = 'round';
  paint.lineJoin = 'round';
  paint.beginPath();
  CARD_ICONS[icon](paint);
  paint.stroke();
  paint.restore();
}

/** The glyphs the rows lead with: a vertical range, a candle's span and an angle, in a 12×12 box. */
const CARD_ICONS: Readonly<Record<InfoCardIcon, (paint: CanvasRenderingContext2D) => void>> = {
  verticalRange: (paint) => {
    paint.moveTo(6, 1.5);
    paint.lineTo(6, 10.5);
    paint.moveTo(3, 4.5);
    paint.lineTo(6, 1.5);
    paint.lineTo(9, 4.5);
    paint.moveTo(3, 7.5);
    paint.lineTo(6, 10.5);
    paint.lineTo(9, 7.5);
  },
  barSpan: (paint) => {
    paint.moveTo(6, 1.5);
    paint.lineTo(6, 10.5);
    paint.rect(3.5, 3.5, 5, 6);
  },
  angle: (paint) => {
    paint.moveTo(1.5, 10.5);
    paint.lineTo(10.5, 10.5);
    paint.moveTo(1.5, 10.5);
    paint.lineTo(9.5, 2.5);
    paint.moveTo(6.5, 10.5);
    paint.arc(1.5, 10.5, 5, 0, -Math.PI / 4, true);
  },
};
