import { MINUS_SIGN } from '../../../shared/format';
import {
  isColorText,
  isFiniteInteger,
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import { fractionalSlotOf, type TimePriceAnchor } from '../geometry/anchorPoint';
import { drawLineEndArrow, strokePolyline } from '../geometry/canvasDraw';
import {
  insideLabelCard,
  labelCardRowHeight,
  measureLabelCard,
  measureLabelCardText,
  opaqueColorOf,
  paintLabelCard,
  setLabelCardFont,
  type LabelCardBox,
  type LabelCardSize,
} from '../geometry/labelCard';
import { formatDuration } from '../geometry/lineGeometry';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  TEXT_FONT_SIZE_OPTIONS,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import {
  barAtOf,
  forecastDirectionOf,
  forecastOutcomeOf,
  type ForecastOutcome,
  type ForecastTarget,
} from './forecastResult';
import {
  forecastAnchorsOf,
  forecastCardBoxes,
  forecastCurvePoints,
  forecastHandles,
  forecastPaneOf,
  nearForecastCurve,
  type ForecastCardBoxes,
  type ForecastCardSizes,
  type ForecastPane,
} from './positionForecastGeometry';

/**
 * The position forecast tool: a curved arrow from a source price to a forecast price, with the cards that read
 * both prices and whether the bars reached the forecast. Its two anchors stay on bar times and prices, the
 * curve is the quarter ellipse centred on the source's bar and the forecast's price, and the outcome is read
 * from the bars on every paint instead of being stored.
 */

/** The tool's id and the rail section it sits in: Forecasting, after the two position tools. */
const POSITION_FORECAST_ID = 'positionForecast';
const POSITION_FORECAST_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** How many anchors a forecast holds: the source price it calls from and the forecast price it calls to. */
const FORECAST_ANCHOR_COUNT = 2;

/** A position forecast is stored as its source and its forecast price, on bar times and prices. */
const FORECAST_POINTS: ChartDrawingPointRule = {
  min: FORECAST_ANCHOR_COUNT,
  max: FORECAST_ANCHOR_COUNT,
  anchor: 'timePrice',
  timeCoordinate: 'bar',
};

/** The rows a forecast reads its line and the colours of its cards back by. */
const LINE_STYLE_ID = 'line';
const SOURCE_COLOR_STYLE_ID = 'sourceColor';
const TARGET_COLOR_STYLE_ID = 'targetColor';
const SUCCESS_COLOR_STYLE_ID = 'successColor';
const FAILURE_COLOR_STYLE_ID = 'failureColor';

/** The input rows a forecast's cards are written with. */
const TEXT_COLOR_INPUT_ID = 'textColor';
const FONT_SIZE_INPUT_ID = 'fontSize';

/** What a forecast starts with: a solid 2 px line, white 12 px writing and blue, green and red cards. */
const FORECAST_COLOR = '#2962ff';
const LINE_WIDTH = 2;
const CARD_TEXT_COLOR = '#ffffff';
const CARD_FONT_SIZE_PX = 12;
const SUCCESS_COLOR = '#4caf50';
const FAILURE_COLOR = '#f23645';

/** What the outcome's card writes once the bars settle it: the forecast reached or missed. */
const SUCCESS_TEXT = 'Success';
const FAILURE_TEXT = 'Failure';

/** The decimals a price reads with while the chart names none, and the decimals a percent change reads with. */
const DEFAULT_PRICE_DIGITS = 2;
const PERCENT_DIGITS = 2;

/** The sign a value at or above zero is written with; a value below it takes the app's minus. */
const PLUS_SIGN = '+';

/** The forecast's rail icon: a curve that leaves its source sideways with an arrowhead at its upright end. */
const FORECAST_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M5 6 C 14 6 19 10 19 17" />
      <path d="M19 17 L 15 15" />
      <path d="M19 17 L 17 13" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** One card a forecast writes: its rows and the opaque colour its box fills with. */
interface ForecastCardContent {
  readonly rows: readonly string[];
  readonly background: string;
}

/** The cards a forecast writes: its source's, its forecast's and, once the bars settle it, its outcome's. */
interface ForecastCards {
  readonly source: ForecastCardContent;
  readonly forecast: ForecastCardContent;
  readonly outcome: ForecastCardContent | undefined;
}

/** One card a forecast paints: the box it covers and the content it writes. */
interface ForecastCardPaint {
  readonly box: LabelCardBox;
  readonly card: ForecastCardContent;
}

/** The measure a card's rows are read with: a paint's own context, or the app's shared text canvas. */
type CardMeasure = (rows: readonly string[]) => LabelCardSize;

const POSITION_FORECAST_SPEC = positionForecastSpec();

/** The position forecast tool: the rail, cursor, rules and drawing spec of the forecast. */
export const positionForecastPlugin: ChartToolPlugin<typeof POSITION_FORECAST_ID> = {
  id: POSITION_FORECAST_ID,
  label: 'Position forecast',
  icon: FORECAST_ICON,
  railGroup: POSITION_FORECAST_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  priceBarsOnly: true,
  toolbarStyle: {
    lineStyleId: LINE_STYLE_ID,
    fillColorId: SOURCE_COLOR_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
  },
  inputs: POSITION_FORECAST_SPEC.rules.inputs,
  styles: POSITION_FORECAST_SPEC.rules.styles,
  points: POSITION_FORECAST_SPEC.rules.points,
  toolClass: pointDrawingToolOf(POSITION_FORECAST_SPEC),
};

/** The drawing spec of a position forecast: what it paints, catches and offers as handles. */
function positionForecastSpec(): GeometricToolSpec {
  return {
    toolId: POSITION_FORECAST_ID,
    pointCount: FORECAST_ANCHOR_COUNT,
    anchorKind: 'timePrice',
    rules: { inputs: forecastInputs(), styles: forecastStyleRows(), points: FORECAST_POINTS },
    paint: paintPositionForecast,
    hitTest: nearPositionForecast,
    handlesFor: forecastHandles,
  };
}

/** The Inputs tab of a forecast: the colour and size its cards are written in. */
function forecastInputs(): SettingInputDefinition[] {
  return [
    { kind: 'color', id: TEXT_COLOR_INPUT_ID, title: 'Text color', defaultValue: CARD_TEXT_COLOR },
    settingInput('int', FONT_SIZE_INPUT_ID, 'Font size', CARD_FONT_SIZE_PX, {
      options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
    }),
  ];
}

/** The Style tab of a forecast: its curve, and one colour row for each card it writes. */
function forecastStyleRows(): SettingStyleDefinition[] {
  return [
    lineStyleDef(LINE_STYLE_ID, 'Lines', {
      visible: true,
      color: FORECAST_COLOR,
      width: LINE_WIDTH,
      style: 'solid',
    }),
    fillColorDef(SOURCE_COLOR_STYLE_ID, 'Source color', FORECAST_COLOR),
    fillColorDef(TARGET_COLOR_STYLE_ID, 'Target color', FORECAST_COLOR),
    fillColorDef(SUCCESS_COLOR_STYLE_ID, 'Success color', SUCCESS_COLOR),
    fillColorDef(FAILURE_COLOR_STYLE_ID, 'Failure color', FAILURE_COLOR),
  ];
}

/** One forecast on the pane: its quarter ellipse, the arrowhead at its end and the cards beside its points. */
export function paintPositionForecast(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const pane = forecastPaneOf(context.host, context.anchors);
  if (pane === undefined) {
    return;
  }
  paintForecastCurve(target.context, pane, readLineStyle(context.settings, LINE_STYLE_ID));
  paintForecastCards(target.context, context, pane);
}

/** Paints the forecast's quarter ellipse in its stored style, and the filled arrowhead along its end. */
function paintForecastCurve(ctx: CanvasRenderingContext2D, pane: ForecastPane, style: LineDrawStyle): void {
  const points = forecastCurvePoints(pane);
  const tip = points[points.length - 1];
  const beforeTip = points[points.length - 2];
  if (!style.visible || tip === undefined || beforeTip === undefined) {
    return;
  }
  strokePolyline(ctx, points, style);
  drawLineEndArrow(ctx, tip, beforeTip, style);
}

/** Paints the source's and the forecast's cards clear of their points, and the outcome's beyond the forecast's. */
function paintForecastCards(ctx: CanvasRenderingContext2D, context: GeometricDrawingContext, pane: ForecastPane): void {
  const cards = forecastCardsOf(context);
  if (cards === undefined) {
    return;
  }
  const fontSize = fontSizeOf(context.settings);
  const rowHeight = labelCardRowHeight(fontSize);
  ctx.save();
  setLabelCardFont(ctx, fontSize);
  const sizes = forecastCardSizesOf(cards, (rows) => measureLabelCard(ctx, rows, rowHeight));
  const boxes = forecastCardBoxes(pane, sizes, context.host.geometry.viewport().chartRect);
  const textColor = textColorOf(context.settings);
  const paints: ForecastCardPaint[] = [
    { box: boxes.source, card: cards.source },
    { box: boxes.forecast, card: cards.forecast },
  ];
  if (boxes.outcome !== undefined && cards.outcome !== undefined) {
    paints.push({ box: boxes.outcome, card: cards.outcome });
  }
  for (const { box, card } of paints) {
    paintLabelCard(ctx, box, rowHeight, {
      rows: card.rows,
      color: textColor,
      background: { visible: true, color: card.background },
    });
  }
  ctx.restore();
}

/** The cards one forecast writes, from its anchors, the chart's bars and the drawing's settings. */
function forecastCardsOf(context: GeometricDrawingContext): ForecastCards | undefined {
  const anchors = forecastAnchorsOf(context.anchors);
  if (anchors === undefined) {
    return undefined;
  }
  const { host, settings } = context;
  const { source, forecast } = anchors;
  const digits = host.barSeries.pricePrecision ?? DEFAULT_PRICE_DIGITS;
  return {
    source: {
      rows: sourceCardRowsOf(host, source, digits),
      background: cardColourOf(settings, SOURCE_COLOR_STYLE_ID),
    },
    forecast: {
      rows: forecastCardRowsOf(host, source, forecast, digits),
      background: cardColourOf(settings, TARGET_COLOR_STYLE_ID),
    },
    outcome: outcomeCardOf(settings, forecastOutcomeAt(host, source, forecast)),
  };
}

/** The source's card rows: the price it calls from, and the instant it sits at while the chart labels one. */
function sourceCardRowsOf(host: ChartToolHost, source: TimePriceAnchor, digits: number): readonly string[] {
  const priceText = priceTextOf(source.price, digits);
  const when = host.formatTimeLabel?.(source.timeMs);
  return when === undefined ? [priceText] : [priceText, when];
}

/** The forecast's card rows: the change it calls, and its price with the instant it sits at. */
function forecastCardRowsOf(
  host: ChartToolHost,
  source: TimePriceAnchor,
  forecast: TimePriceAnchor,
  digits: number,
): readonly string[] {
  const priceText = priceTextOf(forecast.price, digits);
  const when = host.formatTimeLabel?.(forecast.timeMs);
  return [forecastChangeRowText(source, forecast, digits), when === undefined ? priceText : `${priceText}, ${when}`];
}

/** The size each card takes under the one measure a paint or a press reads text with. */
function forecastCardSizesOf(cards: ForecastCards, measure: CardMeasure): ForecastCardSizes {
  return {
    source: measure(cards.source.rows),
    forecast: measure(cards.forecast.rows),
    outcome: cards.outcome === undefined ? undefined : measure(cards.outcome.rows),
  };
}

/** The outcome's card once the bars settle it: nothing while the forecast waits or cannot be known. */
function outcomeCardOf(settings: SettingValues, outcome: ForecastOutcome): ForecastCardContent | undefined {
  if (outcome === 'success') {
    return { rows: [SUCCESS_TEXT], background: cardColourOf(settings, SUCCESS_COLOR_STYLE_ID) };
  }
  if (outcome === 'failure') {
    return { rows: [FAILURE_TEXT], background: cardColourOf(settings, FAILURE_COLOR_STYLE_ID) };
  }
  return undefined;
}

/** The forecast's outcome read from the chart's bars: the bar at its forecast anchor's slot and its reach. */
function forecastOutcomeAt(host: ChartToolHost, source: TimePriceAnchor, forecast: TimePriceAnchor): ForecastOutcome {
  const slot = fractionalSlotOf(host.barSeries, forecast.timeMs);
  if (!Number.isFinite(slot)) {
    return 'unknown';
  }
  const target: ForecastTarget = {
    barIndex: Math.floor(slot),
    price: forecast.price,
    direction: forecastDirectionOf(source.price, forecast.price),
  };
  return forecastOutcomeOf(target, host.barSeries.bars.length - 1, barAtOf(host.barSeries.bars));
}

/** The forecast card's first row: the change it calls, the same in percent, and how long it spans. */
function forecastChangeRowText(source: TimePriceAnchor, forecast: TimePriceAnchor, digits: number): string {
  const change = forecast.price - source.price;
  const changeText = signedText(change, digits);
  const percentText = percentChangeTextOf(change, source.price);
  const paired = percentText === '' ? changeText : `${changeText} (${percentText})`;
  return `${paired} in ${formatDuration(forecast.timeMs - source.timeMs)}`;
}

/** The change as a percent of the source price, and nothing while there is no source price to divide by. */
function percentChangeTextOf(change: number, sourcePrice: number): string {
  if (sourcePrice === 0) {
    return '';
  }
  const percent = (change / sourcePrice) * 100;
  return Number.isFinite(percent) ? `${signedText(percent, PERCENT_DIGITS)}%` : '';
}

/** A value written with the sign the user reads, at `digits` decimals. */
function signedText(value: number, digits: number): string {
  const sign = value < 0 ? MINUS_SIGN : PLUS_SIGN;
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

/** A price written in the chart's own decimals. */
function priceTextOf(price: number, digits: number): string {
  return price.toFixed(digits);
}

/** A card's colour from its style row, made opaque so the chart never shows through the card. */
function cardColourOf(settings: SettingValues, id: string): string {
  return opaqueColorOf(readFillStyle(settings, id).color);
}

/** The colour a forecast's cards are written in, the white they start with while another cannot be read. */
function textColorOf(settings: SettingValues): string {
  const color = settings[TEXT_COLOR_INPUT_ID];
  return isColorText(color) ? color : CARD_TEXT_COLOR;
}

/** The size a forecast's cards are written at, the 12 px they start with while another cannot be read. */
function fontSizeOf(settings: SettingValues): number {
  const size = settings[FONT_SIZE_INPUT_ID];
  return isFiniteInteger(size) ? size : CARD_FONT_SIZE_PX;
}

/** Whether a press at the pane point selects a forecast: on its curve, or on one of the cards it writes. */
function nearPositionForecast(x: number, y: number, context: GeometricDrawingContext): boolean {
  const pane = forecastPaneOf(context.host, context.anchors);
  if (pane === undefined) {
    return false;
  }
  if (nearForecastCurve(forecastCurvePoints(pane), x, y)) {
    return true;
  }
  const boxes = forecastCardBoxesAt(context, pane);
  return boxes !== undefined && insideForecastCards(boxes, x, y);
}

/** The boxes a forecast's cards cover as a press reads them, or undefined while there is no canvas to measure on. */
function forecastCardBoxesAt(context: GeometricDrawingContext, pane: ForecastPane): ForecastCardBoxes | undefined {
  const cards = forecastCardsOf(context);
  if (cards === undefined || typeof document === 'undefined') {
    return undefined;
  }
  const fontSize = fontSizeOf(context.settings);
  const sizes = forecastCardSizesOf(cards, (rows) => measureLabelCardText(rows, fontSize));
  return forecastCardBoxes(pane, sizes, context.host.geometry.viewport().chartRect);
}

/** Whether the pane point lies inside any card a forecast writes. */
function insideForecastCards(boxes: ForecastCardBoxes, x: number, y: number): boolean {
  const cards: readonly (LabelCardBox | undefined)[] = [boxes.source, boxes.forecast, boxes.outcome];
  return cards.some((box) => box !== undefined && insideLabelCard(box, x, y));
}
