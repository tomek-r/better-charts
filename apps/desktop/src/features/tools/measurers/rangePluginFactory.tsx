import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type {
  SettingInputBool,
  SettingInputDefinition,
  SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import { screenPointOf, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawLineEndArrow, drawStyledSegment } from '../geometry/canvasDraw';
import { paintDrawingText } from '../geometry/drawingText';
import { nearSegment, pointInPolygon, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { extendInputs, type FillDrawStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { readSwitch } from '../lines/lineSettings';
import { paintRangeLabel, type RangeAnchorPoints } from './rangeLabel';
import { dateRangeTexts, priceRangeText } from './rangeMeasures';
import {
  DATE_RANGE_MEASURES,
  PRICE_RANGE_MEASURES,
  RANGE_BACKGROUND_STYLE_ID,
  RANGE_LINE_STYLE_ID,
  rangeBorderStyleRow,
  rangeInputs,
  rangeStyleRows,
  readRangeBackgroundStyle,
  readRangeBorderStyle,
  readRangeLineStyle,
  type RangeMeasure,
} from './rangeSettings';

/**
 * The three range measurers: a range of prices, a range of dates, and the range of both. They share their
 * settings, their label card, their anchoring and their rail presentation, and differ only in which way the
 * range reaches the pane: a price range draws its two price borders and the vertical arrow between them, a
 * date range its two date borders and the horizontal arrow, and a range of both draws the two arrows inside
 * the box its anchors span, leaving the outline of that box to the Border row.
 */

/** Which of a range's two measures it spans the pane with: its prices, its dates, or both. */
export type RangeAxis = 'price' | 'date' | 'both';

/** The rail every measurer sits under, listed under the Measurers section of its group. */
const RANGE_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.measurers);

/** The two time-and-price anchors a range spans: the ends the user picks, on bar times and prices. */
const RANGE_POINTS: ChartDrawingPointRule = { min: 2, max: 2, anchor: 'timePrice', timeCoordinate: 'bar' };

/** The switches that reach a price range sideways, its borders and its band to the pane's side edges. */
const EXTEND_LEFT_ID = 'extendLeft';
const EXTEND_RIGHT_ID = 'extendRight';
const EXTEND_SIDES_INPUTS: readonly SettingInputBool[] = extendInputs();

/** The switches that reach a date range up and down, its borders and its band to the pane's top and bottom. */
const EXTEND_TOP_ID = 'extendTop';
const EXTEND_BOTTOM_ID = 'extendBottom';
const EXTEND_VERTICAL_INPUTS: readonly SettingInputBool[] = [
  { kind: 'bool', id: EXTEND_TOP_ID, title: 'Extend Top', defaultValue: false },
  { kind: 'bool', id: EXTEND_BOTTOM_ID, title: 'Extend Bottom', defaultValue: false },
];

/** How many times its own line width an arrow must be long before it carries an arrowhead. */
const ARROW_HEAD_WIDTH_MULTIPLE = 15;

/** The same for a range that points both ways, whose arrows sit inside its box and are the shorter for it. */
const ARROW_HEAD_WIDTH_MULTIPLE_BOTH = 25;

/** What one range measurer is given: its identity, the axis it measures and its rail icon. */
export interface RangePluginOptions<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly axis: RangeAxis;
}

/** One range measurer: the rail, cursor, toolbar and settings every measurer shares around its own spec. */
export function createRangePlugin<Id extends string>(options: RangePluginOptions<Id>): ChartToolPlugin<Id> {
  const spec = rangeSpecOf(options);
  return {
    id: options.id,
    label: options.label,
    icon: options.icon,
    railGroup: RANGE_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: {
      lineStyleId: RANGE_LINE_STYLE_ID,
      fillColorId: RANGE_BACKGROUND_STYLE_ID,
      textColorId: 'textColor',
      textInputId: 'text',
    },
    inputs: spec.rules.inputs,
    styles: spec.rules.styles,
    points: spec.rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The drawing spec of one measurer: what it paints, what it hit-tests and the handles it offers. */
function rangeSpecOf(options: RangePluginOptions<string>): GeometricToolSpec {
  const { axis } = options;
  return {
    toolId: options.id,
    pointCount: RANGE_POINTS.max,
    anchorKind: 'timePrice',
    rules: {
      inputs: inputsOf(axis),
      styles: stylesOf(axis),
      points: RANGE_POINTS,
    },
    paint: (target, context) => paintRange(target, context, axis),
    hitTest: (x, y, context) => nearRange(x, y, context, axis),
    handlesFor: rangeHandles,
  };
}

/** The Inputs tab of one measurer: its own measures' switches, then the ones that reach past its anchors. */
function inputsOf(axis: RangeAxis): SettingInputDefinition[] {
  return rangeInputs(measuresOf(axis), extensionsOf(axis));
}

/** The measures a measurer lists: the prices it spans, the dates it spans, or both. */
function measuresOf(axis: RangeAxis): readonly RangeMeasure[] {
  if (axis === 'price') {
    return PRICE_RANGE_MEASURES;
  }
  if (axis === 'date') {
    return DATE_RANGE_MEASURES;
  }
  return [...PRICE_RANGE_MEASURES, ...DATE_RANGE_MEASURES];
}

/** The switches that reach a measurer past its anchors: sideways for prices, up and down for dates, none for both. */
function extensionsOf(axis: RangeAxis): readonly SettingInputBool[] {
  if (axis === 'price') {
    return EXTEND_SIDES_INPUTS;
  }
  if (axis === 'date') {
    return EXTEND_VERTICAL_INPUTS;
  }
  return [];
}

/** The Style tab of one measurer: the shared rows and, for the one that draws a box, its Border row. */
function stylesOf(axis: RangeAxis): readonly SettingStyleDefinition[] {
  return axis === 'both' ? [...rangeStyleRows(), rangeBorderStyleRow()] : rangeStyleRows();
}

/** What one range paints: its borders, its arrows, the box it fills and the stretch its text is written along. */
interface PaneRange {
  readonly anchors: RangeAnchors;
  readonly borders: readonly PaneSegment[];
  readonly arrows: readonly PaneSegment[];
  readonly box: readonly PanePoint[];
  readonly horizontalMiddle: PaneSegment;
}

/** The two ends of a range in pane CSS px, and the spans between them. */
interface RangeAnchors extends RangeAnchorPoints {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly midX: number;
  readonly midY: number;
}

/** The rows of the Style tab one range paints by, read from its flattened values. */
interface RangePaintSettings {
  readonly line: LineDrawStyle;
  readonly background: FillDrawStyle;
  readonly border: LineDrawStyle;
}

/** The range on the pane, or null while its anchors name no point the pane can place. */
function paneRangeOf(context: GeometricDrawingContext, axis: RangeAxis): PaneRange | null {
  const anchors = rangeAnchorsOf(context);
  if (anchors === null) {
    return null;
  }
  const pane = context.host.geometry.viewport().chartRect;
  if (axis === 'price') {
    return priceRangeOnPane(anchors, context.settings, pane);
  }
  if (axis === 'date') {
    return dateRangeOnPane(anchors, context.settings, pane);
  }
  return bothRangeOnPane(anchors);
}

/** A price range: its two price borders and the vertical arrow at the middle of its dates. */
function priceRangeOnPane(anchors: RangeAnchors, settings: SettingValues, pane: PaneSize): PaneRange {
  const left = readSwitch(settings, EXTEND_LEFT_ID) ? 0 : anchors.minX;
  const right = readSwitch(settings, EXTEND_RIGHT_ID) ? pane.width : anchors.maxX;
  return {
    anchors,
    borders: [
      { x1: left, y1: anchors.first.y, x2: right, y2: anchors.first.y },
      { x1: left, y1: anchors.second.y, x2: right, y2: anchors.second.y },
    ],
    arrows: [{ x1: anchors.midX, y1: anchors.first.y, x2: anchors.midX, y2: anchors.second.y }],
    box: rectangleCorners(left, right, anchors.minY, anchors.maxY),
    horizontalMiddle: horizontalMiddleOf(anchors),
  };
}

/** A date range: its two date borders and the horizontal arrow at the middle of its prices. */
function dateRangeOnPane(anchors: RangeAnchors, settings: SettingValues, pane: PaneSize): PaneRange {
  const top = readSwitch(settings, EXTEND_TOP_ID) ? 0 : anchors.minY;
  const bottom = readSwitch(settings, EXTEND_BOTTOM_ID) ? pane.height : anchors.maxY;
  return {
    anchors,
    borders: [
      { x1: anchors.first.x, y1: top, x2: anchors.first.x, y2: bottom },
      { x1: anchors.second.x, y1: top, x2: anchors.second.x, y2: bottom },
    ],
    arrows: [{ x1: anchors.first.x, y1: anchors.midY, x2: anchors.second.x, y2: anchors.midY }],
    box: rectangleCorners(anchors.minX, anchors.maxX, top, bottom),
    horizontalMiddle: horizontalMiddleOf(anchors),
  };
}

/** A range of both: the box its anchors span, both arrows inside it and the outline the Border row may draw. */
function bothRangeOnPane(anchors: RangeAnchors): PaneRange {
  return {
    anchors,
    borders: rectangleEdges(anchors.minX, anchors.maxX, anchors.minY, anchors.maxY),
    arrows: [
      { x1: anchors.midX, y1: anchors.first.y, x2: anchors.midX, y2: anchors.second.y },
      { x1: anchors.first.x, y1: anchors.midY, x2: anchors.second.x, y2: anchors.midY },
    ],
    box: rectangleCorners(anchors.minX, anchors.maxX, anchors.minY, anchors.maxY),
    horizontalMiddle: horizontalMiddleOf(anchors),
  };
}

/** The four corners of a rectangle, in the order that closes without crossing. */
function rectangleCorners(left: number, right: number, top: number, bottom: number): PanePoint[] {
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

/** The four sides of a rectangle, each as one segment. */
function rectangleEdges(left: number, right: number, top: number, bottom: number): PaneSegment[] {
  const corners = rectangleCorners(left, right, top, bottom);
  return corners.map((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    return { x1: corner.x, y1: corner.y, x2: next.x, y2: next.y };
  });
}

/** The horizontal stretch through the middle of a range, which the drawing's own text is written along. */
function horizontalMiddleOf(anchors: RangeAnchors): PaneSegment {
  return { x1: anchors.minX, y1: anchors.midY, x2: anchors.maxX, y2: anchors.midY };
}

/** The two anchors of a range in pane CSS px, or null while either names no pair the pane can place. */
function rangeAnchorsOf(context: GeometricDrawingContext): RangeAnchors | null {
  if (context.anchors.length < 2) {
    return null;
  }
  const first = panePointOf(context, context.anchors[0]);
  const second = panePointOf(context, context.anchors[1]);
  if (first === null || second === null) {
    return null;
  }
  return anchorsBetween(first, second);
}

/** One anchor in pane CSS px, or null while it carries no time and price the pane can place. */
function panePointOf(context: GeometricDrawingContext, anchor: GeometricAnchor): PanePoint | null {
  const instant = timePriceOf(anchor);
  if (instant === undefined) {
    return null;
  }
  return screenPointOf(context.host.geometry, instant, 'timePrice');
}

/** The spans between two pane points, in the order the user picked them. */
function anchorsBetween(first: PanePoint, second: PanePoint): RangeAnchors {
  return {
    first,
    second,
    minX: Math.min(first.x, second.x),
    maxX: Math.max(first.x, second.x),
    minY: Math.min(first.y, second.y),
    maxY: Math.max(first.y, second.y),
    midX: (first.x + second.x) / 2,
    midY: (first.y + second.y) / 2,
  };
}

/** Every setting one range paints and hit-tests by: the line, the band, and the border only the box draws. */
function paintSettingsOf(settings: SettingValues, axis: RangeAxis): RangePaintSettings {
  const line = readRangeLineStyle(settings);
  return {
    line,
    background: readRangeBackgroundStyle(settings),
    border: axis === 'both' ? readRangeBorderStyle(settings) : line,
  };
}

/** One range on the pane: its band, its borders, its arrows and its measures, in that order. */
export function paintRange(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, axis: RangeAxis): void {
  const range = paneRangeOf(context, axis);
  if (range === null) {
    return;
  }
  const settings = paintSettingsOf(context.settings, axis);
  if (settings.background.visible) {
    drawFillPolygon(target.context, range.box, settings.background.color);
  }
  for (const border of range.borders) {
    drawStyledSegment(target.context, border.x1, border.y1, border.x2, border.y2, settings.border);
  }
  for (const arrow of range.arrows) {
    paintArrow(target.context, arrow, settings.line, axis);
  }
  paintDrawingText(context, target, range.horizontalMiddle);
  paintRangeLabel(target, context, rangeRowsOf(context, axis), range.anchors);
}

/** One arrow of a range in its line style, with a head on its second end while the arrow is long enough. */
function paintArrow(ctx: CanvasRenderingContext2D, arrow: PaneSegment, style: LineDrawStyle, axis: RangeAxis): void {
  drawStyledSegment(ctx, arrow.x1, arrow.y1, arrow.x2, arrow.y2, style);
  const reach = Math.hypot(arrow.x2 - arrow.x1, arrow.y2 - arrow.y1);
  if (!Number.isFinite(reach) || reach < style.width * arrowHeadMultipleOf(axis)) {
    return;
  }
  drawLineEndArrow(ctx, { x: arrow.x2, y: arrow.y2 }, { x: arrow.x1, y: arrow.y1 }, style);
}

/** How many times its own width an arrow of this measurer must be long before it carries an arrowhead. */
function arrowHeadMultipleOf(axis: RangeAxis): number {
  return axis === 'both' ? ARROW_HEAD_WIDTH_MULTIPLE_BOTH : ARROW_HEAD_WIDTH_MULTIPLE;
}

/** The rows a range's card stacks: the price change of a range that measures prices, then the dates it spans. */
function rangeRowsOf(context: GeometricDrawingContext, axis: RangeAxis): string[] {
  const priceRows = axis === 'date' ? [] : [priceRangeText(context)];
  const dateRows = axis === 'price' ? [] : dateRangeTexts(context);
  return [...priceRows, ...dateRows].filter((row) => row !== '');
}

/** Whether a pane point selects a range: on a line it paints, or in the band it fills while that band shows. */
function nearRange(x: number, y: number, context: GeometricDrawingContext, axis: RangeAxis): boolean {
  const range = paneRangeOf(context, axis);
  if (range === null) {
    return false;
  }
  const settings = paintSettingsOf(context.settings, axis);
  const borders = settings.border.visible ? range.borders : [];
  if ([...borders, ...range.arrows].some((segment) => nearSegment(x, y, segment))) {
    return true;
  }
  return settings.background.visible && pointInPolygon(x, y, range.box);
}

/** The two handles of a selected range, one per anchor, each dragging only its own end. */
function rangeHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const anchors = rangeAnchorsOf(context);
  if (anchors === null) {
    return [];
  }
  return [anchorDragHandle('anchorA', 0, anchors.first), anchorDragHandle('anchorB', 1, anchors.second)];
}
