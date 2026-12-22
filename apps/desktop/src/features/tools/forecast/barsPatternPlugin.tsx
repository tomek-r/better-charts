import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import {
  fractionalSlotOf,
  screenPointOf,
  slotToTimeMs,
  timePriceOf,
  type GeometricAnchor,
} from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment, strokePolyline } from '../geometry/canvasDraw';
import { HIT_TOLERANCE_PX, nearPolyline, type PanePoint } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { nearPaneMessageCard, paintPaneMessageCard } from '../geometry/paneMessageCard';
import {
  handleOf,
  paintTwoAnchorPreview,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  BARS_PATTERN_ANCHOR_COUNT,
  BARS_PATTERN_MODES,
  DEFAULT_BARS_PATTERN_MODE,
  barsPatternDrawsBoxes,
  barsPatternGeometryOf,
  barsPatternModeOf,
  barsPatternPlacementOf,
  draggedAnchorPricesOf,
  movedBarsPatternAnchors,
  placedBarsPatternAnchors,
  type BarsPatternCopy,
  type BarsPatternFrame,
  type BarsPatternGeometry,
  type BarsPatternHandle,
  type BarsPatternMode,
  type BarsPatternOptions,
  type BarsPatternPlacement,
} from './barsPatternGeometry';

/**
 * The bars pattern tool: two presses mark a stretch of loaded bars, and the drawing copies those bars so
 * the user can move and stretch the copy. Its four anchors are the copy's start and end and the source's
 * first and last bar; the copy's bars are always read from the loaded bars, mirrored or reversed as the
 * drawing's Inputs ask.
 */

/** The tool's id and the rail section it sits in: Forecasting, after the position forecast. */
const BARS_PATTERN_ID = 'barsPattern';
const BARS_PATTERN_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** How many presses place a bars pattern: the two ends of its source stretch. */
const PRESS_COUNT = 2;

/** A pattern stores the four anchors of its copy and its source, and asks for no coordinates of its own. */
const BARS_PATTERN_POINTS: ChartDrawingPointRule = {
  min: BARS_PATTERN_ANCHOR_COUNT,
  max: BARS_PATTERN_ANCHOR_COUNT,
  anchor: 'timePrice',
  coordinates: 'hidden',
};

/** The ids of the Inputs and of the style row the drawing reads its paint back by. */
const MODE_INPUT_ID = 'mode';
const MIRRORED_INPUT_ID = 'mirrored';
const FLIPPED_INPUT_ID = 'flipped';
const BARS_STYLE_ID = 'bars';

/** The ids of the two handles a selected copy offers. */
const START_HANDLE_ID = 'start';
const END_HANDLE_ID = 'end';

/** The colour, opacity and width the style row starts with. */
const BARS_COLOR = '#2962ff';
const BARS_OPACITY_PERCENT = 90;
const BARS_WIDTH_PX = 2;

/** The least height one of the copy's boxes is drawn at, in pane CSS px, so a flat bar still shows. */
const MIN_BOX_HEIGHT_PX = 1;

/** The grey of the placement preview, and its line width in pane CSS px. */
const PREVIEW_COLOR = '#808080';
const PREVIEW_WIDTH_PX = 1;
const PREVIEW_STYLE: LineDrawStyle = {
  visible: true,
  color: PREVIEW_COLOR,
  width: PREVIEW_WIDTH_PX,
  style: 'solid',
};

/** The card a pattern shows while its source bars are not loaded. */
const MISSING_SOURCE_MESSAGE = 'Bars pattern copies bars that are not loaded';

/** The Mode choices as the drop-down lists them, every mode the geometry reads. */
const MODE_TITLES: Record<BarsPatternMode, string> = {
  bars: 'Bars',
  openClose: 'Open-close',
  lineClose: 'Line close',
  lineOpen: 'Line open',
  lineHigh: 'Line high',
  lineLow: 'Line low',
  lineHl2: 'Line HL2',
};
const MODE_OPTIONS = BARS_PATTERN_MODES.map((mode) => ({ value: mode, title: MODE_TITLES[mode] }));

/** The bars pattern's rail icon: a short run of bars of differing heights, over their baseline. */
const BARS_PATTERN_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M5 9v9M9 5v11M13 8v9M17 6v10" />
      <path d="M4 19h16" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** One copied bar on the pane: where it stands across the pane and the two ys its box spans. */
interface CopiedBar {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

/** A box on the pane in CSS px, as wide as one copied bar is drawn. */
interface PaneBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const BARS_PATTERN_SPEC = barsPatternSpec();

/** The bars pattern tool: the rail, cursor, rules and drawing spec of a copy of loaded bars. */
export const barsPatternPlugin: ChartToolPlugin<typeof BARS_PATTERN_ID> = {
  id: BARS_PATTERN_ID,
  label: 'Bars pattern',
  icon: BARS_PATTERN_ICON,
  railGroup: BARS_PATTERN_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  priceBarsOnly: true,
  toolbarStyle: { lineStyleId: BARS_STYLE_ID },
  inputs: BARS_PATTERN_SPEC.rules.inputs,
  styles: BARS_PATTERN_SPEC.rules.styles,
  points: BARS_PATTERN_SPEC.rules.points,
  toolClass: pointDrawingToolOf(BARS_PATTERN_SPEC),
};

/** The drawing spec of a bars pattern: what it paints, catches, places and offers as its two handles. */
function barsPatternSpec(): GeometricToolSpec {
  return {
    toolId: BARS_PATTERN_ID,
    pointCount: PRESS_COUNT,
    anchorKind: 'timePrice',
    rules: { inputs: barsPatternInputs(), styles: barsPatternStyleRows(), points: BARS_PATTERN_POINTS },
    paint: paintBarsPattern,
    hitTest: nearBarsPattern,
    completeAnchors: placedBarsPatternAnchors,
    moveBody: movedBarsPatternAnchors,
    handlesFor: barsPatternHandles,
  };
}

/** The Inputs of a bars pattern: the mode its bars are read in, and the mirrored and flipped switches. */
function barsPatternInputs(): SettingInputDefinition[] {
  return [
    {
      kind: 'enum',
      id: MODE_INPUT_ID,
      title: 'Mode',
      defaultValue: DEFAULT_BARS_PATTERN_MODE,
      options: MODE_OPTIONS,
    },
    { kind: 'bool', id: MIRRORED_INPUT_ID, title: 'Mirrored', defaultValue: false },
    { kind: 'bool', id: FLIPPED_INPUT_ID, title: 'Flipped', defaultValue: false },
  ];
}

/** The Style tab of a bars pattern: one colour, opacity and width for its boxes and its lines. */
function barsPatternStyleRows(): SettingStyleDefinition[] {
  return [
    lineStyleDef(BARS_STYLE_ID, 'Bars', {
      visible: true,
      color: withOpacityPercent(BARS_COLOR, BARS_OPACITY_PERCENT),
      width: BARS_WIDTH_PX,
      style: 'solid',
    }),
  ];
}

/** Paints a bars pattern: its copy, the card of a source that is not loaded, or the placement preview. */
export function paintBarsPattern(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  if (context.isPreview) {
    paintPreview(target, context);
    return;
  }
  const geometry = geometryOf(context);
  if (geometry.kind === 'missingSource') {
    paintPaneMessageCard(target, context.host, MISSING_SOURCE_MESSAGE);
    return;
  }
  if (geometry.kind === 'none') {
    return;
  }
  const style = readLineStyle(context.settings, BARS_STYLE_ID);
  if (!style.visible) {
    return;
  }
  paintCopy(target.context, context.host, geometry, style);
}

/** The placement preview: a vertical guide at each press and the line between them, until the second press lands. */
function paintPreview(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const paneHeight = context.host.geometry.viewport().chartRect.height;
  for (const anchor of context.anchors) {
    const point = timePriceOf(anchor);
    if (point === undefined) {
      continue;
    }
    const x = context.host.geometry.timeToX(point.timeMs);
    drawStyledSegment(target.context, x, 0, x, paneHeight, PREVIEW_STYLE);
  }
  paintTwoAnchorPreview(target, context, PREVIEW_STYLE);
}

/** Paints the copy: one box per bar for the box modes, or a line through its bars. */
function paintCopy(
  ctx: CanvasRenderingContext2D,
  host: ChartToolHost,
  copy: BarsPatternCopy,
  style: LineDrawStyle,
): void {
  const bars = paneBarsOf(host, copy.placement, copy.frame);
  if (barsPatternDrawsBoxes(copy.frame.mode)) {
    paintBarBoxes(ctx, bars, style);
    return;
  }
  strokePolyline(
    ctx,
    bars.map((bar) => ({ x: bar.x, y: bar.top })),
    style,
  );
}

/** The copied bars on the pane: their even spread from the copy's start x to its end x, and each bar's ys. */
function paneBarsOf(host: ChartToolHost, placement: BarsPatternPlacement, frame: BarsPatternFrame): CopiedBar[] {
  const startX = host.geometry.timeToX(placement.start.timeMs);
  const endX = host.geometry.timeToX(placement.end.timeMs);
  const count = frame.bars.length;
  return frame.bars.map((bar, index) => ({
    x: spreadX(startX, endX, index, count),
    top: host.geometry.priceToY(bar.high),
    bottom: host.geometry.priceToY(bar.low),
  }));
}

/** Where the bar at `index` of `count` stands: evenly spread from the copy's start x to its end x. */
function spreadX(startX: number, endX: number, index: number, count: number): number {
  if (count <= 1) {
    return startX;
  }
  return startX + ((endX - startX) * index) / (count - 1);
}

/** One copied bar's box: as wide as the style's stroke, and at least the least height so a flat bar shows. */
function boxOf(bar: CopiedBar, width: number): PaneBox {
  const half = width / 2;
  return {
    left: bar.x - half,
    right: bar.x + half,
    top: bar.top,
    bottom: bar.top + Math.max(MIN_BOX_HEIGHT_PX, bar.bottom - bar.top),
  };
}

/** One box per copied bar, filled in the drawing's colour; a bar the scale cannot place paints nothing. */
function paintBarBoxes(ctx: CanvasRenderingContext2D, bars: readonly CopiedBar[], style: LineDrawStyle): void {
  for (const bar of bars) {
    const box = boxOf(bar, style.width);
    drawFillPolygon(
      ctx,
      [
        { x: box.left, y: box.top },
        { x: box.right, y: box.top },
        { x: box.right, y: box.bottom },
        { x: box.left, y: box.bottom },
      ],
      style.color,
    );
  }
}

/** Whether a press at the pane point selects the pattern: on its copy, or on the card of a missing source. */
export function nearBarsPattern(x: number, y: number, context: GeometricDrawingContext): boolean {
  const geometry = geometryOf(context);
  if (geometry.kind === 'missingSource') {
    return nearPaneMessageCard(context.host, MISSING_SOURCE_MESSAGE, x, y);
  }
  if (geometry.kind === 'none') {
    return false;
  }
  const style = readLineStyle(context.settings, BARS_STYLE_ID);
  if (!style.visible) {
    return false;
  }
  const bars = paneBarsOf(context.host, geometry.placement, geometry.frame);
  if (barsPatternDrawsBoxes(geometry.frame.mode)) {
    return nearCopiedBars(x, y, bars, style.width);
  }
  return nearPolyline(
    x,
    y,
    bars.map((bar) => ({ x: bar.x, y: bar.top })),
  );
}

/** Whether the point catches a copied bar's box or the stretch between two neighbouring boxes. */
function nearCopiedBars(x: number, y: number, bars: readonly CopiedBar[], width: number): boolean {
  if (bars.some((bar) => nearBox(x, y, boxOf(bar, width)))) {
    return true;
  }
  return nearPolyline(x, y, bars.map(centreOf));
}

/** The middle of a copied bar, which the stretch between two neighbouring boxes runs through. */
function centreOf(bar: CopiedBar): PanePoint {
  return { x: bar.x, y: (bar.top + bar.bottom) / 2 };
}

/** Whether the point lies on a box or within the hit distance of it. */
function nearBox(x: number, y: number, box: PaneBox): boolean {
  return (
    x >= box.left - HIT_TOLERANCE_PX &&
    x <= box.right + HIT_TOLERANCE_PX &&
    y >= box.top - HIT_TOLERANCE_PX &&
    y <= box.bottom + HIT_TOLERANCE_PX
  );
}

/**
 * The two handles of a selected copy: the first on the price its first bar is drawn at and the second on the
 * price its last bar is drawn at, each at the copy's own end. The first drags the copy's start, and the second
 * stretches the copy and moves its end.
 */
export function barsPatternHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const geometry = geometryOf(context);
  if (geometry.kind !== 'copy') {
    return [];
  }
  const { placement, frame } = geometry;
  const startPoint = screenPointOf(
    context.host.geometry,
    { timeMs: placement.start.timeMs, price: frame.firstPrice },
    'timePrice',
  );
  const endPoint = screenPointOf(
    context.host.geometry,
    { timeMs: placement.end.timeMs, price: frame.lastPrice },
    'timePrice',
  );
  if (startPoint === null || endPoint === null) {
    return [];
  }
  const startOnDrag: GeometricHandle['onDrag'] = (anchors, target, barSeries) =>
    draggedCopyAnchors(frame, 'first', anchors, target, barSeries);
  const endOnDrag: GeometricHandle['onDrag'] = (anchors, target, barSeries) =>
    draggedCopyAnchors(frame, 'last', anchors, target, barSeries);
  return [
    handleOf(START_HANDLE_ID, startPoint, 'circle', startOnDrag),
    handleOf(END_HANDLE_ID, endPoint, 'circle', endOnDrag),
  ];
}

/**
 * The anchors a drag of one of the copy's handles leaves: the dragged end moves to the pointer's slot and the
 * copy's two prices are read back from the dragged price, the other handle keeping the price it stands on.
 * The copy's two ends stay at least one slot apart and never cross.
 */
function draggedCopyAnchors(
  frame: BarsPatternFrame,
  handle: BarsPatternHandle,
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  const placement = barsPatternPlacementOf(startAnchors);
  const targetAnchor = timePriceOf(target);
  if (placement === undefined || targetAnchor === undefined) {
    return [...startAnchors];
  }
  const draggedEnd = handle === 'last';
  const pinnedTimeMs = draggedEnd ? placement.start.timeMs : placement.end.timeMs;
  const clearTimeMs = slotShiftedTimeMs(barSeries, pinnedTimeMs, draggedEnd ? 1 : -1);
  const draggedTimeMs = draggedEnd
    ? Math.max(targetAnchor.timeMs, clearTimeMs)
    : Math.min(targetAnchor.timeMs, clearTimeMs);
  const prices = draggedAnchorPricesOf(frame, placement, handle, targetAnchor.price);
  return [
    { timeMs: draggedEnd ? placement.start.timeMs : draggedTimeMs, price: prices.startPrice },
    { timeMs: draggedEnd ? draggedTimeMs : placement.end.timeMs, price: prices.endPrice },
    placement.sourceFirst,
    placement.sourceLast,
  ];
}

/**
 * The instant `slotDelta` bar slots along from `timeMs`, which is the closest the copy's two ends may stand:
 * slots are the pane's unit, so the gap holds over a weekend and on tick charts alike.
 */
function slotShiftedTimeMs(barSeries: TimeModel, timeMs: number, slotDelta: number): number {
  const shiftedMs = slotToTimeMs(barSeries, fractionalSlotOf(barSeries, timeMs) + slotDelta);
  return Number.isFinite(shiftedMs) ? Math.round(shiftedMs) : timeMs;
}

/** What the pattern paints, read from its anchors, its settings and the loaded bars. */
function geometryOf(context: GeometricDrawingContext): BarsPatternGeometry {
  return barsPatternGeometryOf(context.host.barSeries, context.anchors, barsPatternOptionsOf(context.settings));
}

/** The mode and the two switches the drawing's settings hold, each falling back to its default. */
function barsPatternOptionsOf(settings: SettingValues): BarsPatternOptions {
  return {
    mode: barsPatternModeOf(settings[MODE_INPUT_ID]),
    mirrored: settings[MIRRORED_INPUT_ID] === true,
    flipped: settings[FLIPPED_INPUT_ID] === true,
  };
}
