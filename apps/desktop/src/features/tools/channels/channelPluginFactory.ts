import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolGeometry } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import {
  EXTEND_LEFT_INPUT_ID,
  EXTEND_RIGHT_INPUT_ID,
  readLineText,
  readSwitch,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextHAlign,
  readTextItalic,
  readTextVAlign,
  TEXT_COLOR_INPUT_ID,
  TEXT_INPUT_ID,
} from '../lines/lineSettings';
import { fractionalSlotOf, timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../geometry/anchorPoint';
import { drawAngledLineText, drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import {
  clipLineToRect,
  distanceToLine,
  HIT_TOLERANCE_PX,
  paneSidesReach,
  pointAtX,
  pointInPolygon,
  polygonBetweenLines,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
import {
  extendInputs,
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  textSettingsInputs,
  type LineDrawStyle,
  type TextVerticalAlign,
} from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  paintTwoAnchorPreview,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';

/**
 * The channel tools: two boundary lines over the same time span, the band between them filled, and the
 * handles that move either line. A channel's third anchor shapes its second edge — parallel to the first,
 * flat at its price, or mirrored — and everything else (the extents, the fill, the hit test, the schemas
 * and the rail presentation) is one rule here, so a channel plugin is its icon and its defaults.
 *
 * `channelPluginOf` is the shell the whole family shares, the regression trend included: it declares the
 * rail, cursor, toolbar and settings every channel tool has around the spec that draws its own geometry.
 */

/** The rail every channel sits under, as one section of the trend line tools. */
const CHANNEL_RAIL_GROUP = { id: 'trendLines', label: 'Trend line tools', section: 'Channels' } as const;

/** The style ids a channel stores its two edges, the band between them and, when it has one, its midline. */
const CHANNEL_EDGE_STYLE_ID = 'edge';
const CHANNEL_FILL_STYLE_ID = 'fill';
const CHANNEL_MIDLINE_STYLE_ID = 'midline';

/** The switch that shows a parallel channel's dashed midline. */
const SHOW_MIDLINE_INPUT_ID = 'showMidline';
const SHOW_MIDLINE_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_MIDLINE_INPUT_ID,
  title: 'Show Midline',
  defaultValue: true,
};

/** The toolbar buttons every band channel offers: its line colour and width, its fill, and its label's text. */
const CHANNEL_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  lineStyleId: CHANNEL_EDGE_STYLE_ID,
  fillColorId: CHANNEL_FILL_STYLE_ID,
  textColorId: TEXT_COLOR_INPUT_ID,
  textInputId: TEXT_INPUT_ID,
};

/** The three time-and-price anchors a channel places: two for its edges and one that shapes the second. */
const CHANNEL_POINTS: ChartDrawingPointRule = { min: 3, max: 3, anchor: 'timePrice', timeCoordinate: 'bar' };

/** One end of one of a channel's edges: the instant it sits on and the price it names. */
interface ChannelEnd {
  readonly timeMs: number;
  readonly price: number;
}

/** One edge of a channel, drawn between the two anchor instants at the prices it names there. */
interface ChannelEdge {
  readonly start: ChannelEnd;
  readonly end: ChannelEnd;
}

/** The two edges a channel paints between, in the pane's own time and price terms. */
interface ChannelBand {
  readonly first: ChannelEdge;
  readonly second: ChannelEdge;
}

/** The three anchors a channel places, in the order its gesture clicks them. */
interface ChannelEnds {
  readonly first: TimePriceAnchor;
  readonly second: TimePriceAnchor;
  readonly third: TimePriceAnchor;
}

/** The pane's extent in CSS px. */
interface PaneSize {
  readonly width: number;
  readonly height: number;
}

/** A channel in pane CSS px: both edges, the band the fill covers, its midline and how far its ends reach. */
interface PaneChannel {
  readonly pane: PaneSize;
  readonly first: PaneSegment;
  readonly second: PaneSegment;
  readonly band: readonly PanePoint[];
  readonly midline: PaneSegment | null;
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** How a channel's third anchor shapes its second edge. */
export type ChannelShape = 'parallel' | 'flat' | 'mirrored';

/** The colours, widths and dashes a channel tool starts with. */
export interface ChannelStyleDefaults {
  /** Both boundary edges, which one style paints. */
  readonly edge: LineDrawStyle;
  /** The band between them. */
  readonly fill: string;
  /** The dashed midline of a parallel channel; omitted by a channel that has none. */
  readonly midline?: LineDrawStyle;
}

/** What one band channel declares: its identity, the way its third anchor shapes it, and its defaults. */
export interface ChannelPluginOptions<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly shape: ChannelShape;
  readonly styles: ChannelStyleDefaults;
}

/** A channel-family tool as the shared shell reads it: the rail's presentation and the drawing's own spec. */
export interface ChannelToolDefinition<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly spec: GeometricToolSpec;
  /** The toolbar buttons the tool's settings offer, defaulting to a band channel's lines and background. */
  readonly toolbarStyle?: NonNullable<ChartToolPlugin['toolbarStyle']>;
}

/** What one channel shape adds to the shared spec: the band its anchors name and the handles its second edge shows. */
interface ChannelShapeSpec {
  readonly band: (context: GeometricDrawingContext) => ChannelBand | null;
  readonly secondHandles: (first: PaneSegment, second: PaneSegment) => GeometricHandle[];
}

/** The three ways a channel's third anchor shapes its second edge. */
const CHANNEL_SHAPES: Readonly<Record<ChannelShape, ChannelShapeSpec>> = {
  parallel: { band: parallelBandOf, secondHandles: parallelSecondHandles },
  flat: { band: flatBandOf, secondHandles: flatSecondHandles },
  mirrored: { band: mirroredBandOf, secondHandles: mirroredSecondHandles },
};

/** A channel drawn as a band between its two edges. */
export function createChannelPlugin<Id extends string>(options: ChannelPluginOptions<Id>): ChartToolPlugin<Id> {
  const shape = CHANNEL_SHAPES[options.shape];
  const hasMidline = options.styles.midline !== undefined;
  return channelPluginOf({
    id: options.id,
    label: options.label,
    icon: options.icon,
    spec: {
      toolId: options.id,
      pointCount: 3,
      anchorKind: 'timePrice',
      rules: {
        inputs: [...channelTextInputs(options.styles), ...extendInputs(), ...(hasMidline ? [SHOW_MIDLINE_INPUT] : [])],
        styles: channelStyles(options.styles),
        points: CHANNEL_POINTS,
      },
      paint(target, context) {
        const band = shape.band(context);
        if (band !== null) {
          paintChannel(target, context, band, hasMidline);
          return;
        }
        paintTwoAnchorPreview(target, context, readLineStyle(context.settings, CHANNEL_EDGE_STYLE_ID));
      },
      hitTest: (x, y, context) => {
        const band = shape.band(context);
        return band !== null && nearChannel(x, y, context, band, hasMidline);
      },
      handlesFor: (context) => {
        const band = shape.band(context);
        return band === null ? [] : channelHandlesOf(context, band, shape);
      },
    },
  });
}

/** The plugin of a channel-family tool: the shared rail, cursor, toolbar and settings around one spec. */
export function channelPluginOf<Id extends string>(definition: ChannelToolDefinition<Id>): ChartToolPlugin<Id> {
  const { id, label, icon, spec } = definition;
  return {
    id,
    label,
    icon,
    railGroup: CHANNEL_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    inputs: spec.rules.inputs,
    styles: spec.rules.styles,
    points: spec.rules.points,
    toolbarStyle: definition.toolbarStyle ?? CHANNEL_TOOLBAR_STYLE,
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The Style tab of a channel: its edges, the band between them, and its midline when it has one. */
function channelStyles(defaults: ChannelStyleDefaults): readonly SettingStyleDefinition[] {
  const midline =
    defaults.midline === undefined ? [] : [lineStyleDef(CHANNEL_MIDLINE_STYLE_ID, 'Midline', defaults.midline)];
  return [
    lineStyleDef(CHANNEL_EDGE_STYLE_ID, 'Lines', defaults.edge),
    fillColorDef(CHANNEL_FILL_STYLE_ID, 'Background', defaults.fill),
    ...midline,
  ];
}

/**
 * The Inputs of a channel's label: TradingView starts it at the top-left of the band, written in the
 * channel's own line colour, and calls the middle of its vertical choice `Inside`.
 */
function channelTextInputs(styles: ChannelStyleDefaults): SettingInputDefinition[] {
  return textSettingsInputs({
    middleLabel: 'Inside',
    color: styles.edge.color,
    vAlign: 'top',
    hAlign: 'left',
  });
}

/** The two edges a parallel channel draws: the anchors' own line, and the same line shifted onto the third. */
function parallelBandOf(context: GeometricDrawingContext): ChannelBand | null {
  return bandOf(context, (first, ends) => {
    const shift = ends.third.price - priceAlongEdge(ends.first, ends.second, ends.third.timeMs, context.host.barSeries);
    return shiftedEdge(first, shift);
  });
}

/** The edges a flat top/bottom draws: the sloped first edge and a flat second one at the third anchor's price. */
function flatBandOf(context: GeometricDrawingContext): ChannelBand | null {
  return bandOf(context, (_first, ends) => flatEdge(ends.first, ends.second, ends.third.price));
}

/** The edges a disjoint channel draws: the first edge and the edge whose price change mirrors it. */
function mirroredBandOf(context: GeometricDrawingContext): ChannelBand | null {
  return bandOf(context, (_first, ends) => mirroredEdge(ends.first, ends.second, ends.third.price));
}

/** The band a channel's anchors name, with the second edge the shape derives; null while one is missing. */
function bandOf(
  context: GeometricDrawingContext,
  secondEdge: (first: ChannelEdge, ends: ChannelEnds) => ChannelEdge,
): ChannelBand | null {
  const ends = channelEndsOf(context.anchors);
  if (ends === null) {
    return null;
  }
  const first = edgeOf(ends.first, ends.second);
  return { first, second: secondEdge(first, ends) };
}

/** The three anchors a channel holds, or null while one of them is missing or carries no pair. */
function channelEndsOf(anchors: readonly GeometricAnchor[]): ChannelEnds | null {
  const first = timePriceOf(anchors[0]);
  const second = timePriceOf(anchors[1]);
  const third = timePriceOf(anchors[2]);
  return first === undefined || second === undefined || third === undefined ? null : { first, second, third };
}

/** One edge of a channel, from the first anchor's time and price to the second's. */
function edgeOf(start: ChannelEnd, end: ChannelEnd): ChannelEdge {
  return { start, end };
}

/** The edge shifted by a price difference: the parallel edge of a channel. */
function shiftedEdge(edge: ChannelEdge, shift: number): ChannelEdge {
  return { start: shiftedEnd(edge.start, shift), end: shiftedEnd(edge.end, shift) };
}

/** One end of an edge moved by a price difference, keeping its instant. */
function shiftedEnd(end: ChannelEnd, shift: number): ChannelEnd {
  return { timeMs: end.timeMs, price: end.price + shift };
}

/** A horizontal edge over the two anchor instants, at one price. */
function flatEdge(first: ChannelEnd, second: ChannelEnd, price: number): ChannelEdge {
  return { start: { timeMs: first.timeMs, price }, end: { timeMs: second.timeMs, price } };
}

/**
 * A disjoint channel's second edge: the third anchor's price is where it ends, at the second anchor's
 * instant, so it runs the opposite way to the first edge, as TradingView places it.
 */
export function mirroredEdge(first: ChannelEnd, second: ChannelEnd, anchorPrice: number): ChannelEdge {
  return {
    start: { timeMs: first.timeMs, price: anchorPrice + (second.price - first.price) },
    end: { timeMs: second.timeMs, price: anchorPrice },
  };
}

/**
 * The price the line through two anchors names at an instant, interpolated over the pane's own bar slots:
 * a line drawn straight on the pane is straight in slots, so a session gap must not bend it.
 */
function priceAlongEdge(from: ChannelEnd, to: ChannelEnd, timeMs: number, barSeries: TimeModel): number {
  const fromSlot = fractionalSlotOf(barSeries, from.timeMs);
  const toSlot = fractionalSlotOf(barSeries, to.timeMs);
  const slot = fractionalSlotOf(barSeries, timeMs);
  if (!Number.isFinite(fromSlot) || !Number.isFinite(toSlot) || !Number.isFinite(slot) || fromSlot === toSlot) {
    return from.price;
  }
  return from.price + ((slot - fromSlot) / (toSlot - fromSlot)) * (to.price - from.price);
}

/** The channel in pane CSS px, or null while an anchor names no pane point. */
function paneChannelOf(context: GeometricDrawingContext, band: ChannelBand, hasMidline: boolean): PaneChannel | null {
  const edges = paneEdgesOf(context, band);
  if (edges === null) {
    return null;
  }
  const { first, second } = edges;
  const pane = context.host.geometry.viewport().chartRect;
  // TradingView's switches reach past the channel's own anchors, whichever side of the pane those are on.
  const { extendLeft, extendRight } = paneSidesReach(
    first.x1,
    first.x2,
    readSwitch(context.settings, EXTEND_LEFT_INPUT_ID),
    readSwitch(context.settings, EXTEND_RIGHT_INPUT_ID),
  );
  const from = extendLeft ? 0 : Math.min(first.x1, first.x2);
  const to = extendRight ? pane.width : Math.max(first.x1, first.x2);
  const showsMidline = hasMidline && readSwitch(context.settings, SHOW_MIDLINE_INPUT_ID);
  return {
    pane,
    first,
    second,
    band: polygonBetweenLines(first, second, from, to),
    midline: showsMidline ? midlineOf(first, second, from, to) : null,
    extendLeft,
    extendRight,
  };
}

/** Both edges of a channel in pane CSS px, or null while an anchor names no point. */
function paneEdgesOf(
  context: GeometricDrawingContext,
  band: ChannelBand,
): { readonly first: PaneSegment; readonly second: PaneSegment } | null {
  const first = paneSegmentOf(context.host.geometry, band.first);
  const second = paneSegmentOf(context.host.geometry, band.second);
  return first === null || second === null ? null : { first, second };
}

/** One channel edge in pane CSS px, or null while an end names no point. */
function paneSegmentOf(geometry: ChartToolGeometry, edge: ChannelEdge): PaneSegment | null {
  const start = panePointOf(geometry, edge.start);
  const end = panePointOf(geometry, edge.end);
  return start === null || end === null ? null : { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

/** One end of an edge in pane CSS px, or null while the scale cannot place it. */
function panePointOf(geometry: ChartToolGeometry, end: ChannelEnd): PanePoint | null {
  const x = geometry.timeToX(end.timeMs);
  const y = geometry.priceToY(end.price);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** The midline of a parallel channel: halfway between its two edges, over the reach its edges have. */
function midlineOf(first: PaneSegment, second: PaneSegment, from: number, to: number): PaneSegment | null {
  const firstFrom = pointAtX(first, from);
  const firstTo = pointAtX(first, to);
  const secondFrom = pointAtX(second, from);
  const secondTo = pointAtX(second, to);
  if (firstFrom === null || firstTo === null || secondFrom === null || secondTo === null) {
    return null;
  }
  const start = midpointOf(firstFrom, secondFrom);
  const end = midpointOf(firstTo, secondTo);
  return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

/** The point halfway between two pane points. */
function midpointOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/** The first point of a segment. */
function startOf({ x1, y1 }: PaneSegment): PanePoint {
  return { x: x1, y: y1 };
}

/** The second point of a segment. */
function endOf({ x2, y2 }: PaneSegment): PanePoint {
  return { x: x2, y: y2 };
}

/** The channel on the pane: its fill under its two edges and, for a parallel channel, its dashed midline. */
function paintChannel(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  band: ChannelBand,
  hasMidline: boolean,
): void {
  const channel = paneChannelOf(context, band, hasMidline);
  if (channel === null) {
    return;
  }
  const settings = context.settings;
  const fill = readFillStyle(settings, CHANNEL_FILL_STYLE_ID);
  const edge = readLineStyle(settings, CHANNEL_EDGE_STYLE_ID);
  if (fill.visible) {
    drawFillPolygon(target.context, channel.band, fill.color);
  }
  for (const line of [channel.first, channel.second]) {
    const clipped = clipLineToRect(
      line.x1,
      line.y1,
      line.x2,
      line.y2,
      channel.pane,
      channel.extendLeft,
      channel.extendRight,
    );
    if (clipped !== null) {
      drawStyledSegment(target.context, clipped.x1, clipped.y1, clipped.x2, clipped.y2, edge);
    }
  }
  if (channel.midline !== null) {
    const midline = readLineStyle(settings, CHANNEL_MIDLINE_STYLE_ID);
    const { x1, y1, x2, y2 } = channel.midline;
    drawStyledSegment(target.context, x1, y1, x2, y2, midline);
  }
  paintChannelText(context, target, channel);
}

/**
 * The label a channel carries, drawn along the segment `channelTextSegment` names for its vertical alignment.
 * A selected channel with no text offers the `+ Add text` cue along that segment instead, and reports the box
 * a press on the cue is matched against.
 */
function paintChannelText(
  context: GeometricDrawingContext,
  target: ChartDrawingPaintTarget,
  channel: PaneChannel,
): void {
  // While the app's editor is open on this drawing it draws the text itself, so the channel paints none and
  // reports no cue: the press that ends the edit belongs to the pointerdown listener, not to the chart.
  if (context.editingText === true) {
    context.setTextHitBox?.(undefined);
    return;
  }
  const text = readLineText(context.settings);
  const vAlign = readTextVAlign(context.settings);
  const seg = channelTextSegment(channel, text, vAlign);
  const { hitBox } = drawAngledLineText(target.context, seg.x1, seg.y1, seg.x2, seg.y2, text, {
    color: readTextColor(context.settings),
    fontSize: readTextFontSize(context.settings),
    selected: context.selected,
    bold: readTextBold(context.settings),
    italic: readTextItalic(context.settings),
    vAlign,
    hAlign: readTextHAlign(context.settings),
  });
  context.setTextHitBox?.(hitBox);
}

function channelTextSegment(channel: PaneChannel, text: string, vAlign: TextVerticalAlign): PaneSegment {
  if (text.trim() === '' || vAlign === 'middle') {
    return {
      x1: (channel.first.x1 + channel.second.x1) / 2,
      y1: (channel.first.y1 + channel.second.y1) / 2,
      x2: (channel.first.x2 + channel.second.x2) / 2,
      y2: (channel.first.y2 + channel.second.y2) / 2,
    };
  }
  const firstMidY = (channel.first.y1 + channel.first.y2) / 2;
  const secondMidY = (channel.second.y1 + channel.second.y2) / 2;
  const upperEdge = firstMidY <= secondMidY ? channel.first : channel.second;
  const lowerEdge = firstMidY <= secondMidY ? channel.second : channel.first;
  return vAlign === 'top' ? upperEdge : lowerEdge;
}

/** Whether a pane point selects the channel: on one of its edges, or inside the band they enclose. */
function nearChannel(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  band: ChannelBand,
  hasMidline: boolean,
): boolean {
  const channel = paneChannelOf(context, band, hasMidline);
  if (channel === null) {
    return false;
  }
  const onEdge = [channel.first, channel.second].some(
    ({ x1, y1, x2, y2 }) =>
      distanceToLine(x, y, x1, y1, x2, y2, channel.extendLeft, channel.extendRight) <= HIT_TOLERANCE_PX,
  );
  return onEdge || pointInPolygon(x, y, channel.band);
}

/** The handles of a selected channel: two corners on its first edge, then the ones its shape adds. */
function channelHandlesOf(
  context: GeometricDrawingContext,
  band: ChannelBand,
  shape: ChannelShapeSpec,
): GeometricHandle[] {
  const edges = paneEdgesOf(context, band);
  if (edges === null) {
    return [];
  }
  const { first, second } = edges;
  return [
    anchorDragHandle('baseStart', 0, startOf(first)),
    anchorDragHandle('baseEnd', 1, endOf(first)),
    ...shape.secondHandles(first, second),
  ];
}

/** A parallel channel's second edge: two corners that move the offset and a midpoint that widens it. */
function parallelSecondHandles(first: PaneSegment, second: PaneSegment): GeometricHandle[] {
  return [
    anchorDragHandle('offsetStart', 2, startOf(second)),
    anchorDragHandle('offsetEnd', 2, endOf(second)),
    widthHandle('baseMiddle', midpointOf(startOf(first), endOf(first)), moveFirstEdge),
    widthHandle('offsetMiddle', midpointOf(startOf(second), endOf(second)), moveSecondEdge),
  ];
}

/** A flat top/bottom's flat edge: two corners that move its price, the time span staying with the anchors. */
function flatSecondHandles(_first: PaneSegment, second: PaneSegment): GeometricHandle[] {
  return [priceHandle('flatStart', 2, startOf(second)), priceHandle('flatEnd', 2, endOf(second))];
}

/** A disjoint channel's second edge: the third anchor's corner and the derived corner that widens the band. */
function mirroredSecondHandles(_first: PaneSegment, second: PaneSegment): GeometricHandle[] {
  return [anchorDragHandle('reference', 2, endOf(second)), widthHandle('derived', startOf(second), moveMirroredEdge)];
}

/** A rounded-square handle at an edge's midpoint, which widens the channel without tilting or stretching it. */
function widthHandle(id: string, at: PanePoint, onDrag: GeometricHandle['onDrag']): GeometricHandle {
  return { id, x: at.x, y: at.y, shape: 'square', onDrag };
}

/** A circle at a corner whose drag moves only the price of the anchor at `index`. */
function priceHandle(id: string, index: number, at: PanePoint): GeometricHandle {
  return { id, x: at.x, y: at.y, shape: 'circle', onDrag: priceReplacedAt(index) };
}

/** A drag of a parallel channel's first edge midpoint: it widens the channel, the other edge staying put. */
function moveFirstEdge(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  return draggedAnchors(startAnchors, target, (ends, pointer) => {
    const travel = pointer.price - priceAlongEdge(ends.first, ends.second, pointer.timeMs, barSeries);
    return startAnchors.map((anchor, index) => (index < 2 ? anchorMovedByPrice(anchor, travel) : anchor));
  });
}

/** A drag of a parallel channel's second edge midpoint: only its offset from the first edge changes. */
function moveSecondEdge(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  return draggedAnchors(startAnchors, target, (ends, pointer) => {
    const shift = ends.third.price - priceAlongEdge(ends.first, ends.second, ends.third.timeMs, barSeries);
    const onEdge = priceAlongEdge(ends.first, ends.second, pointer.timeMs, barSeries) + shift;
    return startAnchors.map((anchor, index) =>
      index === 2 ? anchorAtPrice(anchor, ends.third.price + pointer.price - onEdge) : anchor,
    );
  });
}

/**
 * A drag of the derived corner, at the second anchor's instant: it sets the third anchor's price, whose own
 * instant stays, so the mirrored edge ends on the pointer's price there.
 */
function moveMirroredEdge(startAnchors: readonly GeometricAnchor[], target: GeometricAnchor): GeometricAnchor[] {
  return draggedAnchors(startAnchors, target, (ends, pointer) => {
    const price = pointer.price - (ends.second.price - ends.first.price);
    return startAnchors.map((anchor, index) => (index === 2 ? anchorAtPrice(anchor, price) : anchor));
  });
}

/**
 * The anchors one of the three edge drags leaves behind: the anchors `moved` answers for a press that names
 * a channel, and the anchors untouched by a press whose anchors or pointer carry no time and price.
 */
function draggedAnchors(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  moved: (ends: ChannelEnds, pointer: TimePriceAnchor) => readonly GeometricAnchor[],
): GeometricAnchor[] {
  const ends = channelEndsOf(startAnchors);
  const pointer = timePriceOf(target);
  return ends === null || pointer === undefined ? [...startAnchors] : [...moved(ends, pointer)];
}

/** The anchors with the price of the one at `index` moved, its instant staying where it was. */
function priceReplacedAt(index: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) => {
    const pointer = timePriceOf(target);
    if (pointer === undefined) {
      return [...startAnchors];
    }
    const { price } = pointer;
    return startAnchors.map((anchor, position) => (position === index ? anchorAtPrice(anchor, price) : anchor));
  };
}

/** The anchor with its price replaced, keeping the instant it holds. */
function anchorAtPrice(anchor: GeometricAnchor, price: number): GeometricAnchor {
  return 'timeMs' in anchor ? { timeMs: anchor.timeMs, price } : { price };
}

/** The anchor moved by a price difference, keeping the instant it holds. */
function anchorMovedByPrice(anchor: GeometricAnchor, shift: number): GeometricAnchor {
  return 'price' in anchor ? anchorAtPrice(anchor, anchor.price + shift) : anchor;
}
