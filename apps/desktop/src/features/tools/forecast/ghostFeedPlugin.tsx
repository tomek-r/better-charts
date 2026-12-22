import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  isFiniteInteger,
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import { settingStyle, settingStyleKey, type SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import { fractionalSlotOf, slotToTimeMs, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment, strokePolyline } from '../geometry/canvasDraw';
import {
  HIT_TOLERANCE_PX,
  nearPolyline,
  nearSegment,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
  type PlacementPress,
  type PlacementStep,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  DEFAULT_AVERAGE_HIGH_LOW,
  DEFAULT_VARIANCE_PERCENT,
  DEFAULT_VARIATION,
  GHOST_FEED_MAX_ANCHORS,
  GHOST_FEED_MIN_ANCHORS,
  MAX_VARIANCE_PERCENT,
  MIN_AVERAGE_HIGH_LOW,
  MIN_VARIANCE_PERCENT,
  MIN_VARIATION,
  ghostAverageHighLowOf,
  ghostCandleOf,
  ghostNoiseOf,
  ghostPointSizeOf,
  ghostSegmentSlots,
  ghostSegmentsOf,
  ghostSlotOf,
  ghostVariationOf,
  type GhostSegment,
  type GhostShape,
  type SlotWindow,
} from './ghostFeedGeometry';

/**
 * The ghost feed tool: presses set points, and candles the tool invents run along the lines between
 * them. The lines are the straight middle line between each two points on the pane; every slot a line
 * fills carries one candle, drawn around the line's price there from numbers its variation, segment and
 * slot pick, so a repaint, a move, a zoom or a restart shows the same candles.
 */

/** The tool's id and the rail section it sits in: Forecasting, right after the bars pattern. */
const GHOST_FEED_ID = 'ghostFeed';
const GHOST_FEED_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** A feed stores the points its presses set and hides its coordinates, which its candles never read. */
const GHOST_FEED_POINTS: ChartDrawingPointRule = {
  min: GHOST_FEED_MIN_ANCHORS,
  max: GHOST_FEED_MAX_ANCHORS,
  anchor: 'timePrice',
  coordinates: 'hidden',
};

/** The ids of the three Inputs the candles are read from. */
const AVERAGE_HIGH_LOW_INPUT_ID = 'averageHighLow';
const VARIANCE_INPUT_ID = 'variance';
const VARIATION_INPUT_ID = 'variation';

/** The ids of the Style rows the drawing paints its candles and its lines by. */
const CANDLES_STYLE_ID = 'candles';
const CANDLE_UP_STYLE_ID = 'candleUp';
const CANDLE_DOWN_STYLE_ID = 'candleDown';
const BORDERS_STYLE_ID = 'borders';
const BORDER_UP_STYLE_ID = 'borderUp';
const BORDER_DOWN_STYLE_ID = 'borderDown';
const WICK_STYLE_ID = 'wick';
const LINES_STYLE_ID = 'lines';

/** The colours, opacity and widths a ghost feed starts with. */
const CANDLE_UP_COLOR = '#ace5dc';
const CANDLE_DOWN_COLOR = '#faa1a4';
const BORDER_UP_COLOR = '#089981';
const BORDER_DOWN_COLOR = '#f23645';
const WICK_COLOR = '#808080';
const CANDLES_OPACITY_PERCENT = 50;
const LINES_COLOR = '#808080';
const LINES_WIDTH_PX = 1;
const BORDER_WIDTH_PX = 1;
const WICK_WIDTH_PX = 1;

/** The whole percent an opacity is written in, and the digits a pane that names none writes prices with. */
const WHOLE_PERCENT = 100;
const DEFAULT_PRICE_DIGITS = 0;

/** How wide a candle body is at a bar spacing: the share of the spacing the chart's own bodies take. */
const CANDLE_BODY_SHARE = 0.6;
const MIN_CANDLE_BODY_WIDTH_PX = 1;

/** How many slots a paint reaches past each edge of the pane, so a body half in the pane is still drawn. */
const SLOT_WINDOW_MARGIN = 1;
/** The fewest points a run of line holds: a lone point the pane can place has no stretch to paint or catch. */
const MIN_LINE_RUN_POINTS = 2;
/** No bound at all: a drawing whose anchors all stand at one place fills a single slot, so the walk is short. */
const WHOLE_SLOT_SPAN: SlotWindow = { from: -Infinity, to: Infinity };

/** The id prefix of a selected feed's handles, one per point, numbered in the drawing's own order. */
const ANCHOR_HANDLE_PREFIX = 'anchor-';

/** The ghost feed's rail icon: a slanted line with three candles running along it. */
const GHOST_FEED_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 18L20 6" />
      <path d="M8 12h2v4H8zM12 9h2v4h-2zM16 6h2v4h-2z" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

const GHOST_FEED_SPEC = ghostFeedSpec();

/** The ghost feed tool: the rail, cursor, rules and drawing spec of a feed of invented candles. */
export const ghostFeedPlugin: ChartToolPlugin<typeof GHOST_FEED_ID> = {
  id: GHOST_FEED_ID,
  label: 'Ghost feed',
  icon: GHOST_FEED_ICON,
  railGroup: GHOST_FEED_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  priceBarsOnly: true,
  toolbarStyle: { lineStyleId: LINES_STYLE_ID },
  inputs: GHOST_FEED_SPEC.rules.inputs,
  styles: GHOST_FEED_SPEC.rules.styles,
  points: GHOST_FEED_SPEC.rules.points,
  toolClass: pointDrawingToolOf(GHOST_FEED_SPEC),
};

/** The drawing spec of a ghost feed: what it paints, catches, places and offers as its handles. */
function ghostFeedSpec(): GeometricToolSpec {
  return {
    toolId: GHOST_FEED_ID,
    pointCount: GHOST_FEED_MAX_ANCHORS,
    anchorKind: 'timePrice',
    rules: { inputs: ghostFeedInputs(), styles: ghostFeedStyleRows(), points: GHOST_FEED_POINTS },
    placementPress: ghostPlacementStep,
    placedSettings: ghostPlacedSettings,
    paint: paintGhostFeed,
    hitTest: nearGhostFeed,
    handlesFor: ghostFeedHandles,
  };
}

/** The Inputs of a ghost feed: the candles' average high-low and variance, and the variation seeding them. */
function ghostFeedInputs(): SettingInputDefinition[] {
  return [
    settingInput('int', AVERAGE_HIGH_LOW_INPUT_ID, 'Average high-low', DEFAULT_AVERAGE_HIGH_LOW, {
      minValue: MIN_AVERAGE_HIGH_LOW,
    }),
    settingInput('int', VARIANCE_INPUT_ID, 'Variance', DEFAULT_VARIANCE_PERCENT, {
      minValue: MIN_VARIANCE_PERCENT,
      maxValue: MAX_VARIANCE_PERCENT,
    }),
    settingInput('int', VARIATION_INPUT_ID, 'Variation', DEFAULT_VARIATION, { minValue: MIN_VARIATION }),
  ];
}

/** The Style tab of a ghost feed: its candles' opacity, colours, borders and wicks, and its lines. */
function ghostFeedStyleRows(): SettingStyleDefinition[] {
  return [
    settingStyle('opacity', CANDLES_STYLE_ID, 'Candles', {
      defaults: { visible: true, opacity: CANDLES_OPACITY_PERCENT },
    }),
    settingStyle('color', CANDLE_UP_STYLE_ID, 'Up', {
      parentId: CANDLES_STYLE_ID,
      defaults: { color: CANDLE_UP_COLOR },
    }),
    settingStyle('color', CANDLE_DOWN_STYLE_ID, 'Down', {
      parentId: CANDLES_STYLE_ID,
      defaults: { color: CANDLE_DOWN_COLOR },
    }),
    settingStyle('toggle', BORDERS_STYLE_ID, 'Borders', { defaults: { visible: true } }),
    settingStyle('color', BORDER_UP_STYLE_ID, 'Up border', {
      parentId: BORDERS_STYLE_ID,
      defaults: { color: BORDER_UP_COLOR },
    }),
    settingStyle('color', BORDER_DOWN_STYLE_ID, 'Down border', {
      parentId: BORDERS_STYLE_ID,
      defaults: { color: BORDER_DOWN_COLOR },
    }),
    fillColorDef(WICK_STYLE_ID, 'Wick', WICK_COLOR),
    lineStyleDef(LINES_STYLE_ID, 'Lines', {
      visible: true,
      color: LINES_COLOR,
      width: LINES_WIDTH_PX,
      style: 'solid',
    }),
  ];
}

/**
 * What one press does while a ghost feed is placed: a press on the slot of the last point ends the
 * drawing as it stands, and is ignored while a single point stands alone, since a feed holds two points
 * at the least; the press that places the last point the feed may hold ends it too.
 */
export function ghostPlacementStep(host: ChartToolHost, press: PlacementPress): PlacementStep {
  const placed = press.anchors;
  const last = placed[placed.length - 1];
  if (last !== undefined && pressSlotOf(host, last) === pressSlotOf(host, press.anchor)) {
    return placed.length === 1 ? { kind: 'ignored' } : { kind: 'finished', anchors: placed };
  }
  const anchors = [...placed, press.anchor];
  return anchors.length >= GHOST_FEED_MAX_ANCHORS ? { kind: 'finished', anchors } : { kind: 'placing', anchors };
}

/**
 * The settings a placed ghost feed starts with: the Average high-low the loaded bars' mean high-low in
 * points gives, and the Variation its first point picks. The preview of the same points reads them too,
 * so finishing a feed changes none of its candles.
 */
export function ghostPlacedSettings(host: ChartToolHost, anchors: readonly GeometricAnchor[]): SettingValues {
  const digits = priceDigitsOf(host);
  const averageHighLow = ghostAverageHighLowOf(host.barSeries, digits);
  const first = timePriceOf(anchors[0]);
  if (first === undefined) {
    return { [AVERAGE_HIGH_LOW_INPUT_ID]: averageHighLow };
  }
  return {
    [AVERAGE_HIGH_LOW_INPUT_ID]: averageHighLow,
    [VARIATION_INPUT_ID]: ghostVariationOf(first, host.barSeries, digits),
  };
}

/** Paints a ghost feed: the runs of its line, then the candles those runs carry. */
export function paintGhostFeed(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const layout = layoutOf(context);
  const lineStyle = readLineStyle(context.settings, LINES_STYLE_ID);
  for (const line of layout.lines) {
    strokePolyline(target.context, line, lineStyle);
  }
  paintCandles(target.context, layout.candles, candlePaintOf(context.settings));
}

/** Whether a press at the pane point selects a ghost feed: on a run of its line, or on one of its candles. */
export function nearGhostFeed(x: number, y: number, context: GeometricDrawingContext): boolean {
  const layout = layoutOf(context);
  return (
    layout.lines.some((line) => nearPolyline(x, y, line)) || layout.candles.some((candle) => nearCandle(x, y, candle))
  );
}

/** The handle of every point of a selected ghost feed, each dragging that one point where the pointer goes. */
export function ghostFeedHandles(context: GeometricDrawingContext): GeometricHandle[] {
  return context.anchors.flatMap((anchor, index) => {
    const at = panePointOf(context.host, anchor);
    return at === null ? [] : [anchorDragHandle(`${ANCHOR_HANDLE_PREFIX}${index}`, index, at)];
  });
}

/** One candle as the pane paints it: where it stands, how wide its body is and the ys it spans. */
interface PaneCandle {
  readonly x: number;
  readonly bodyWidth: number;
  /** The top of its wick, at its high. */
  readonly highY: number;
  /** The bottom of its wick, at its low. */
  readonly lowY: number;
  /** The higher of its open and its close, which is the top of its body. */
  readonly bodyTop: number;
  readonly bodyBottom: number;
  readonly rising: boolean;
}

/** One segment's middle line on the pane: the straight line its candles stand around, and a body's width. */
interface PaneMiddle {
  readonly segment: GhostSegment;
  readonly from: PanePoint;
  readonly to: PanePoint;
  readonly bodyWidth: number;
}

/** The numbers one ghost feed's candles are read from, resolved once for a paint or a hit test. */
interface CandleRecipe {
  readonly shape: GhostShape;
  readonly variation: number;
  readonly pointSize: number;
}

/**
 * Everything a ghost feed lays out on the pane: the runs of line the pane can place, each painted and
 * caught as its own polyline, and the candles those runs carry.
 */
interface GhostLayout {
  readonly lines: readonly (readonly PanePoint[])[];
  readonly candles: readonly PaneCandle[];
}

/** How a ghost feed paints its candles, read from its rules' Style rows. */
interface CandlePaint {
  /** Whether the candles paint at all: the Candles row's own checkbox. */
  readonly visible: boolean;
  /** How solid the candles are as a whole, in whole percent. */
  readonly opacityPercent: number;
  readonly upColor: string;
  readonly downColor: string;
  readonly borderUpColor: string;
  readonly borderDownColor: string;
  readonly borders: boolean;
  readonly wicks: boolean;
  readonly wickColor: string;
}

/** The layout of one ghost feed on the pane, which its paint and its hit test both read. */
function layoutOf(context: GeometricDrawingContext): GhostLayout {
  const host = context.host;
  const segments = ghostSegmentsOf(context.anchors, host.barSeries);
  return {
    lines: paneLinesOf(host, context.anchors),
    candles: paneCandlesOf(host, segments, candleRecipeOf(context), paneSlotWindow(host, segments)),
  };
}

/**
 * The runs of the drawing's line the pane can place, in anchor order: an anchor holding no point, or a
 * price the pane cannot place, ends the run before it, so no run joins across it and none of its
 * neighbouring stretches is painted or caught.
 */
function paneLinesOf(host: ChartToolHost, anchors: readonly GeometricAnchor[]): PanePoint[][] {
  const runs: PanePoint[][] = [];
  let run: PanePoint[] = [];
  const endRun = (): void => {
    if (run.length >= MIN_LINE_RUN_POINTS) {
      runs.push(run);
    }
    run = [];
  };
  for (const anchor of anchors) {
    const point = panePointOf(host, anchor);
    if (point === null) {
      endRun();
      continue;
    }
    run.push(point);
  }
  endRun();
  return runs;
}

/** One anchor as the pane places it: null while it holds no point or the pane cannot place its price. */
function panePointOf(host: ChartToolHost, anchor: GeometricAnchor): PanePoint | null {
  const point = timePriceOf(anchor);
  if (point === undefined) {
    return null;
  }
  const geometry = host.geometry;
  const placed = { x: geometry.timeToX(point.timeMs), y: geometry.priceToY(point.price) };
  return Number.isFinite(placed.x) && Number.isFinite(placed.y) ? placed : null;
}

/** The shape and the variation a drawing's settings name, each unreadable value falling back to its default. */
function candleRecipeOf(context: GeometricDrawingContext): CandleRecipe {
  const averageHighLow = context.settings[AVERAGE_HIGH_LOW_INPUT_ID];
  const variancePercent = context.settings[VARIANCE_INPUT_ID];
  const variation = context.settings[VARIATION_INPUT_ID];
  return {
    shape: {
      averageHighLow: isFiniteInteger(averageHighLow) ? averageHighLow : DEFAULT_AVERAGE_HIGH_LOW,
      variancePercent: isFiniteInteger(variancePercent) ? variancePercent : DEFAULT_VARIANCE_PERCENT,
    },
    variation: isFiniteInteger(variation) ? variation : DEFAULT_VARIATION,
    pointSize: ghostPointSizeOf(priceDigitsOf(context.host)),
  };
}

/** The digits the pane a ghost feed sits on writes its prices with, which set how far one point reaches. */
function priceDigitsOf(host: ChartToolHost): number {
  const digits: number | undefined = host.barSeries.pricePrecision;
  return digits ?? DEFAULT_PRICE_DIGITS;
}

/**
 * The slots the pane shows, both ends included: the walk of candles stays inside them, so a feed spent
 * far off screen costs nothing to repaint. Two anchors standing at different places name the pane's own
 * bar spacing, so they place the whole scale; a feed that offers none of them is one slot wide.
 */
function paneSlotWindow(host: ChartToolHost, segments: readonly GhostSegment[]): SlotWindow {
  const width = host.geometry.viewport().chartRect.width;
  for (const segment of segments) {
    const window = slotWindowOf(host, segment, width);
    if (window !== null) {
      return window;
    }
  }
  return WHOLE_SLOT_SPAN;
}

/** The slots the pane shows, read from one segment whose anchors stand at different x and different slots. */
function slotWindowOf(host: ChartToolHost, segment: GhostSegment, paneWidth: number): SlotWindow | null {
  const geometry = host.geometry;
  const fromSlot = fractionalSlotOf(host.barSeries, segment.start.timeMs);
  const toSlot = fractionalSlotOf(host.barSeries, segment.end.timeMs);
  const fromX = geometry.timeToX(segment.start.timeMs);
  const toX = geometry.timeToX(segment.end.timeMs);
  const slotSpan = toSlot - fromSlot;
  const xSpan = toX - fromX;
  if (!Number.isFinite(slotSpan) || !Number.isFinite(xSpan) || slotSpan === 0 || xSpan === 0) {
    return null;
  }
  const pxPerSlot = xSpan / slotSpan;
  const leftSlot = fromSlot - fromX / pxPerSlot;
  const rightSlot = fromSlot + (paneWidth - fromX) / pxPerSlot;
  return {
    from: Math.floor(Math.min(leftSlot, rightSlot)) - SLOT_WINDOW_MARGIN,
    to: Math.ceil(Math.max(leftSlot, rightSlot)) + SLOT_WINDOW_MARGIN,
  };
}

/** The candles a ghost feed paints, in paint order: one per slot its segments fill inside the window. */
function paneCandlesOf(
  host: ChartToolHost,
  segments: readonly GhostSegment[],
  recipe: CandleRecipe,
  window: SlotWindow,
): PaneCandle[] {
  return segments.flatMap((segment) => segmentCandlesOf(host, segment, recipe, window));
}

/** The candles one segment paints: none while the pane cannot place its middle line, and none off the pane. */
function segmentCandlesOf(
  host: ChartToolHost,
  segment: GhostSegment,
  recipe: CandleRecipe,
  window: SlotWindow,
): PaneCandle[] {
  const middle = middleOf(host, segment);
  if (middle === null) {
    return [];
  }
  return ghostSegmentSlots(segment, window).flatMap((slot) => {
    const candle = paneCandleOf(host, middle, slot, recipe);
    return candle === null ? [] : [candle];
  });
}

/**
 * The middle line of one segment as the pane draws it, straight between its two anchors: a candle stands
 * as far from the line as the line stands from its price. Null while the pane cannot place both ends on
 * different x, since a vertical middle line has no price along it to stand a candle around.
 */
function middleOf(host: ChartToolHost, segment: GhostSegment): PaneMiddle | null {
  const geometry = host.geometry;
  const barSeries = host.barSeries;
  const from = { x: geometry.timeToX(segment.start.timeMs), y: geometry.priceToY(segment.start.price) };
  const to = { x: geometry.timeToX(segment.end.timeMs), y: geometry.priceToY(segment.end.price) };
  const startSlot = fractionalSlotOf(barSeries, segment.start.timeMs);
  const endSlot = fractionalSlotOf(barSeries, segment.end.timeMs);
  const slotSpan = endSlot - startSlot;
  if (![from.x, from.y, to.x, to.y, slotSpan].every(Number.isFinite) || slotSpan === 0 || from.x === to.x) {
    return null;
  }
  const pxPerSlot = Math.abs((to.x - from.x) / slotSpan);
  return { segment, from, to, bodyWidth: candleBodyWidthOf(pxPerSlot) };
}

/** How wide a candle body is at a bar spacing, in pane CSS px: about what the chart's own candles take. */
function candleBodyWidthOf(pxPerSlot: number): number {
  return Math.max(MIN_CANDLE_BODY_WIDTH_PX, Math.floor(pxPerSlot * CANDLE_BODY_SHARE));
}

/**
 * One candle of a segment on the pane, read at one slot: null while the slot stands off the pane, or
 * while the pane cannot place the prices the candle holds.
 */
function paneCandleOf(host: ChartToolHost, middle: PaneMiddle, slot: number, recipe: CandleRecipe): PaneCandle | null {
  const geometry = host.geometry;
  const x = geometry.timeToX(slotToTimeMs(host.barSeries, slot));
  if (!Number.isFinite(x) || x < 0 || x > geometry.viewport().chartRect.width) {
    return null;
  }
  const along = (x - middle.from.x) / (middle.to.x - middle.from.x);
  const middlePrice = geometry.yToPrice(middle.from.y + along * (middle.to.y - middle.from.y));
  const noise = ghostNoiseOf(recipe.variation, middle.segment.index, slot - middle.segment.firstSlot);
  const candle = ghostCandleOf(middlePrice, recipe.pointSize, recipe.shape, noise);
  const highY = geometry.priceToY(candle.high);
  const lowY = geometry.priceToY(candle.low);
  const openY = geometry.priceToY(candle.open);
  const closeY = geometry.priceToY(candle.close);
  if (![highY, lowY, openY, closeY].every(Number.isFinite)) {
    return null;
  }
  return {
    x,
    bodyWidth: middle.bodyWidth,
    highY,
    lowY,
    bodyTop: Math.min(openY, closeY),
    bodyBottom: Math.max(openY, closeY),
    rising: candle.rising,
  };
}

/** Paints every candle at the style's own opacity, as one group, so bodies, borders and wicks blend alike. */
function paintCandles(ctx: CanvasRenderingContext2D, candles: readonly PaneCandle[], paint: CandlePaint): void {
  if (!paint.visible) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = paint.opacityPercent / WHOLE_PERCENT;
  for (const candle of candles) {
    paintCandle(ctx, candle, paint);
  }
  ctx.restore();
}

/** One candle: its wick, its body and its border, in the colours the way it closes takes. */
function paintCandle(ctx: CanvasRenderingContext2D, candle: PaneCandle, paint: CandlePaint): void {
  if (paint.wicks) {
    paintWick(ctx, candle, paint.wickColor);
  }
  const outline = bodyOutlineOf(candle);
  drawFillPolygon(ctx, outline, candle.rising ? paint.upColor : paint.downColor);
  if (paint.borders) {
    const borderColor = candle.rising ? paint.borderUpColor : paint.borderDownColor;
    strokePolyline(ctx, outline, solidStrokeOf(borderColor, BORDER_WIDTH_PX));
  }
}

/** A candle's wick: a line from its high to its body, and one from its body down to its low. */
function paintWick(ctx: CanvasRenderingContext2D, candle: PaneCandle, color: string): void {
  const stroke = solidStrokeOf(color, WICK_WIDTH_PX);
  const spans: readonly (readonly [number, number])[] = [
    [candle.highY, candle.bodyTop],
    [candle.bodyBottom, candle.lowY],
  ];
  for (const [fromY, toY] of spans) {
    drawStyledSegment(ctx, candle.x, fromY, candle.x, toY, stroke);
  }
}

/** The corners of a candle's body, and its first again: the same points fill the body and stroke its border. */
function bodyOutlineOf(candle: PaneCandle): PanePoint[] {
  const left = candle.x - candle.bodyWidth / 2;
  const right = candle.x + candle.bodyWidth / 2;
  return [
    { x: left, y: candle.bodyTop },
    { x: right, y: candle.bodyTop },
    { x: right, y: candle.bodyBottom },
    { x: left, y: candle.bodyBottom },
    { x: left, y: candle.bodyTop },
  ];
}

/** A one-colour solid stroke of the given width, which is how a body's border and a wick are stroked. */
function solidStrokeOf(color: string, width: number): LineDrawStyle {
  return { visible: true, color, width, style: 'solid' };
}

/** Whether a press at the pane point catches a candle: on its body, or on its wick above or below it. */
function nearCandle(x: number, y: number, candle: PaneCandle): boolean {
  const half = candle.bodyWidth / 2 + HIT_TOLERANCE_PX;
  const onBody =
    Math.abs(x - candle.x) <= half &&
    y >= candle.bodyTop - HIT_TOLERANCE_PX &&
    y <= candle.bodyBottom + HIT_TOLERANCE_PX;
  const wick: PaneSegment = { x1: candle.x, y1: candle.highY, x2: candle.x, y2: candle.lowY };
  return onBody || nearSegment(x, y, wick);
}

/** The candle paint a drawing's stored values name, each row it cannot read falling back to its default. */
function candlePaintOf(settings: SettingValues): CandlePaint {
  const opacity = settings[settingStyleKey(CANDLES_STYLE_ID, 'opacity')];
  const wick = readFillStyle(settings, WICK_STYLE_ID);
  return {
    visible: settings[settingStyleKey(CANDLES_STYLE_ID, 'visible')] === true,
    opacityPercent: isFiniteInteger(opacity) ? opacity : CANDLES_OPACITY_PERCENT,
    upColor: readFillStyle(settings, CANDLE_UP_STYLE_ID).color,
    downColor: readFillStyle(settings, CANDLE_DOWN_STYLE_ID).color,
    borderUpColor: readFillStyle(settings, BORDER_UP_STYLE_ID).color,
    borderDownColor: readFillStyle(settings, BORDER_DOWN_STYLE_ID).color,
    borders: settings[settingStyleKey(BORDERS_STYLE_ID, 'visible')] === true,
    wicks: wick.visible,
    wickColor: wick.color,
  };
}

/** The whole slot a press lands on, which is how a press on the last point's own slot is recognised. */
function pressSlotOf(host: ChartToolHost, anchor: GeometricAnchor): number {
  const point = timePriceOf(anchor);
  return point === undefined ? 0 : ghostSlotOf(host.barSeries, point.timeMs);
}
