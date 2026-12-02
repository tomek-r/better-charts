import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawingPointRule, ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import {
  settingStyleKey,
  type SettingStyleDefinition,
  type SettingStyleLevel,
} from '../../chart/engine/settings/settingStyles';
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
import {
  drawAnchorPriceLabels,
  drawAngledLineText,
  drawFillPolygon,
  drawStyledSegment,
  type AnchorPriceLabel,
} from '../geometry/canvasDraw';
import {
  clipLineToRect,
  distanceToLine,
  HIT_TOLERANCE_PX,
  paneSidesReach,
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
  TEXT_FONT_SIZE_OPTIONS,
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
 * A channel strokes its lines from either of two sets of Style rows: its own two edges in one style, or one
 * line per level, which TradingView offers as seven editable coefficients counted in edge-to-edge shifts.
 * The fill always spans the band between the 0 level and the 1 level, whichever set the channel declares.
 *
 * `channelPluginOf` is the shell the whole family shares, the regression trend included: it declares the
 * rail, cursor, toolbar and settings every channel tool has around the spec that draws its own geometry.
 */

/** The rail every channel sits under, as one section of the trend line tools. */
const CHANNEL_RAIL_GROUP = { id: 'trendLines', label: 'Trend line tools', section: 'Channels' } as const;

/** The style ids a channel with no levels stores its two edges and the band between them under. */
const CHANNEL_EDGE_STYLE_ID = 'edge';
const CHANNEL_FILL_STYLE_ID = 'fill';

/** The three time-and-price anchors a channel places: two for its edges and one that shapes the second. */
const CHANNEL_POINTS: ChartDrawingPointRule = { min: 3, max: 3, anchor: 'timePrice', timeCoordinate: 'bar' };

/** The input ids TradingView's Prices switch and the size it writes its prices in are stored under. */
const SHOW_PRICES_INPUT_ID = 'showPrices';
const PRICES_FONT_SIZE_INPUT_ID = 'pricesFontSize';

/** The size TradingView writes an anchor's price at until the drawing's own Prices font size is chosen. */
const DEFAULT_PRICES_FONT_SIZE = 12;

/** TradingView's Prices switch: whether every anchor's price is written beside that anchor. */
const PRICES_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_PRICES_INPUT_ID,
  title: 'Prices',
  defaultValue: false,
};

/** The size a channel writes its anchor prices in, among the sizes every text of a drawing offers. */
const PRICES_FONT_SIZE_INPUT: SettingInputDefinition = {
  kind: 'int',
  id: PRICES_FONT_SIZE_INPUT_ID,
  title: 'Prices font size',
  defaultValue: DEFAULT_PRICES_FONT_SIZE,
  options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
};

/** The Style rows of TradingView's Prices switch, which a channel that writes no prices leaves out. */
const ANCHOR_PRICE_INPUTS: readonly SettingInputDefinition[] = [PRICES_INPUT, PRICES_FONT_SIZE_INPUT];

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

/** A channel in pane CSS px: both edges, the band the fill covers and how far its ends reach. */
interface PaneChannel {
  readonly pane: PaneSize;
  readonly first: PaneSegment;
  readonly second: PaneSegment;
  readonly band: readonly PanePoint[];
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** How a channel's third anchor shapes its second edge. */
export type ChannelShape = 'parallel' | 'flat' | 'mirrored';

/** One line a channel strokes: the edge it follows and the row whose style paints it. */
interface ChannelLine {
  readonly edge: ChannelEdge;
  readonly style: LineDrawStyle;
}

/** One line a channel strokes on the pane: where it runs, and the style its row paints it in. */
interface PaneLine {
  readonly segment: PaneSegment;
  readonly style: LineDrawStyle;
}

/** One row of a channel's lines: the id its style is stored under and the style its lines start in. */
interface ChannelLineRow {
  readonly id: string;
  readonly style: LineDrawStyle;
}

/** The lines one drawing of a channel strokes, from its own settings and the band its anchors name. */
type ChannelLinesOf = (settings: SettingValues, band: ChannelBand) => ChannelLine[];

/** The Style tab's line rows, the row the toolbar edits, and the lines a drawing of the channel strokes. */
interface ChannelLineRows {
  readonly definitions: readonly SettingStyleDefinition[];
  readonly leading: ChannelLineRow;
  readonly linesOf: ChannelLinesOf;
}

/** The colours, widths and dashes a channel tool starts with. */
export interface ChannelStyleDefaults {
  /** Both boundary edges in one style; omitted by a channel drawn at its levels instead. */
  readonly edge?: LineDrawStyle;
  /** The band between its edges. */
  readonly fill: string;
  /** One row per level the channel strokes, each in its own style; omitted by a channel with fixed edges. */
  readonly levels?: readonly SettingStyleLevel[];
}

/** What one band channel declares: its identity, the way its third anchor shapes it, and its defaults. */
export interface ChannelPluginOptions<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly shape: ChannelShape;
  readonly styles: ChannelStyleDefaults;
  /**
   * Whether the Style tab offers TradingView's Prices switch, which writes each anchor's price beside that
   * anchor; a channel that leaves it out writes none, as the parallel channel does.
   */
  readonly anchorPrices?: boolean;
  /** Turns the settings an older version of the tool stored into the rows it draws with now. */
  readonly upgradeSettings?: ChartDrawingRules['upgradeSettings'];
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
  const lines = channelLineRowsOf(options.styles);
  return channelPluginOf({
    id: options.id,
    label: options.label,
    icon: options.icon,
    toolbarStyle: channelToolbarStyle(lines.leading.id),
    spec: {
      toolId: options.id,
      pointCount: 3,
      anchorKind: 'timePrice',
      rules: {
        inputs: channelInputsOf(options, lines.leading.style.color),
        styles: [...lines.definitions, fillColorDef(CHANNEL_FILL_STYLE_ID, 'Background', options.styles.fill)],
        points: CHANNEL_POINTS,
        upgradeSettings: options.upgradeSettings,
      },
      paint(target, context) {
        const band = shape.band(context);
        if (band === null) {
          paintTwoAnchorPreview(target, context, readLineStyle(context.settings, lines.leading.id));
          return;
        }
        paintChannel(target, context, band, lines);
      },
      hitTest: (x, y, context) => {
        const band = shape.band(context);
        return band !== null && nearChannel(x, y, context, band, lines);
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
    upgradeSettings: spec.rules.upgradeSettings,
    toolbarStyle: definition.toolbarStyle ?? channelToolbarStyle(CHANNEL_EDGE_STYLE_ID),
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The toolbar buttons every band channel offers: a line's colour, width and dash, the fill, and its label. */
function channelToolbarStyle(lineStyleId: string): NonNullable<ChartToolPlugin['toolbarStyle']> {
  return {
    lineStyleId,
    fillColorId: CHANNEL_FILL_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  };
}

/** The rows a channel strokes its lines in: one per level, or its two edges in a single row. */
function channelLineRowsOf(styles: ChannelStyleDefaults): ChannelLineRows {
  const levels = styles.levels ?? [];
  if (levels.length > 0) {
    return levelLineRowsOf(levels);
  }
  return edgeLineRows(styles.edge);
}

/** A channel's levels as its rows, the first level it shows leading them onto the toolbar. */
function levelLineRowsOf(levels: readonly SettingStyleLevel[]): ChannelLineRows {
  const leading = levels.find(({ defaults }) => defaults.visible) ?? levels[0];
  return {
    definitions: levels,
    leading: { id: leading.id, style: leading.defaults },
    linesOf: (settings, band) => levelLinesOf(settings, band, levels),
  };
}

/** A channel's two edges in one row, which is the row its toolbar and its label read. */
function edgeLineRows(edge: LineDrawStyle | undefined): ChannelLineRows {
  if (edge === undefined) {
    throw new Error('A channel declares the level or the edge its lines are drawn in.');
  }
  return {
    definitions: [lineStyleDef(CHANNEL_EDGE_STYLE_ID, 'Lines', edge)],
    leading: { id: CHANNEL_EDGE_STYLE_ID, style: edge },
    linesOf: edgeLinesOf,
  };
}

/**
 * The Inputs of a channel's label: TradingView starts it at the top-left of the band, written in the
 * channel's own line colour, and calls the middle of its vertical choice `Inside`.
 */
function channelTextInputs(color: string): SettingInputDefinition[] {
  return textSettingsInputs({ middleLabel: 'Inside', color, vAlign: 'top', hAlign: 'left' });
}

/** The Style inputs a channel declares: its label, its Extend switches and, while it offers them, its Prices. */
function channelInputsOf<Id extends string>(
  options: ChannelPluginOptions<Id>,
  lineColor: string,
): SettingInputDefinition[] {
  const prices = options.anchorPrices === true ? ANCHOR_PRICE_INPUTS : [];
  return [...channelTextInputs(lineColor), ...extendInputs(), ...prices];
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

/** The edge shifted by a price difference: the parallel edge of a channel, and a level of its band. */
function shiftedEdge(edge: ChannelEdge, shift: number): ChannelEdge {
  return { start: shiftedEnd(edge.start, shift), end: shiftedEnd(edge.end, shift) };
}

/** One end of an edge moved by a price difference, keeping its instant. */
function shiftedEnd(end: ChannelEnd, shift: number): ChannelEnd {
  return { timeMs: end.timeMs, price: end.price + shift };
}

/**
 * The edge a level draws: the first edge shifted by its coefficient times the band's own shift, so 0 is the
 * first edge, 1 the second one and a quarter a quarter of the way between them.
 */
function levelEdgeOf({ first, second }: ChannelBand, coefficient: number): ChannelEdge {
  return shiftedEdge(first, coefficient * (second.start.price - first.start.price));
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

/**
 * The lines a channel with levels strokes: one edge at each coefficient it shows, in that level's own style.
 * A level the settings leave hidden, or leave without a readable coefficient, strokes nothing.
 */
function levelLinesOf(settings: SettingValues, band: ChannelBand, levels: readonly SettingStyleLevel[]): ChannelLine[] {
  return levels.flatMap(({ id }): ChannelLine[] => {
    const style = readLineStyle(settings, id);
    const coefficient = settings[settingStyleKey(id, 'value')];
    if (!style.visible || typeof coefficient !== 'number' || !Number.isFinite(coefficient)) {
      return [];
    }
    return [{ edge: levelEdgeOf(band, coefficient), style }];
  });
}

/** The lines a channel with two fixed edges strokes, both in the one edge row's style. */
function edgeLinesOf(settings: SettingValues, band: ChannelBand): ChannelLine[] {
  const style = readLineStyle(settings, CHANNEL_EDGE_STYLE_ID);
  return [
    { edge: band.first, style },
    { edge: band.second, style },
  ];
}

/** The channel in pane CSS px, or null while an anchor names no pane point. */
function paneChannelOf(context: GeometricDrawingContext, band: ChannelBand): PaneChannel | null {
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
  return { pane, first, second, band: polygonBetweenLines(first, second, from, to), extendLeft, extendRight };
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

/** The first point of a segment. */
function startOf({ x1, y1 }: PaneSegment): PanePoint {
  return { x: x1, y: y1 };
}

/** The second point of a segment. */
function endOf({ x2, y2 }: PaneSegment): PanePoint {
  return { x: x2, y: y2 };
}

/** The point halfway between two pane points. */
function midpointOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/** The channel on the pane: its fill under the lines its own rows stroke, then its prices and its label. */
function paintChannel(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  band: ChannelBand,
  lines: ChannelLineRows,
): void {
  const channel = paneChannelOf(context, band);
  if (channel === null) {
    return;
  }
  const fill = readFillStyle(context.settings, CHANNEL_FILL_STYLE_ID);
  if (fill.visible) {
    drawFillPolygon(target.context, channel.band, fill.color);
  }
  for (const line of paneLinesOf(context, lines.linesOf(context.settings, band))) {
    paintChannelLine(target, channel, line);
  }
  const lineColor = readLineStyle(context.settings, lines.leading.id).color;
  paintAnchorPrices(context, target, channel, lineColor);
  paintChannelText(context, target, channel);
}

/**
 * Every anchor's price written beside that anchor, while the drawing's Prices switch is on: in the channel's
 * own line colour, at the size its Prices font size names.
 */
function paintAnchorPrices(
  context: GeometricDrawingContext,
  target: ChartDrawingPaintTarget,
  channel: PaneChannel,
  lineColor: string,
): void {
  if (!readSwitch(context.settings, SHOW_PRICES_INPUT_ID)) {
    return;
  }
  const labels = anchorPriceLabelsOf(context, channel);
  drawAnchorPriceLabels(target.context, labels, lineColor, readPricesFontSize(context.settings));
}

/** One price label per anchor of the channel, in the order the gesture placed them. */
function anchorPriceLabelsOf(context: GeometricDrawingContext, channel: PaneChannel): AnchorPriceLabel[] {
  const ends = channelEndsOf(context.anchors);
  if (ends === null) {
    return [];
  }
  return [ends.first, ends.second, ends.third].flatMap((end): AnchorPriceLabel[] => {
    const point = panePointOf(context.host.geometry, end);
    return point === null ? [] : [anchorPriceLabelOf(point, end.price, channel)];
  });
}

/** One anchor's price beside that anchor, on the side its band leaves free so no label covers the band. */
function anchorPriceLabelOf(anchor: PanePoint, price: number, channel: PaneChannel): AnchorPriceLabel {
  const side = anchor.y <= bandMiddleYAt(channel, anchor.x) ? 'above' : 'below';
  return { x: anchor.x, y: anchor.y, price, side };
}

/** Where the channel's band is centred at one pane x: halfway between its two edges there. */
function bandMiddleYAt({ first, second }: PaneChannel, x: number): number {
  return (segmentYAt(first, x) + segmentYAt(second, x)) / 2;
}

/** The y a segment passes through at one pane x; a segment without width keeps the y of its own ends. */
function segmentYAt({ x1, y1, x2, y2 }: PaneSegment, x: number): number {
  return x1 === x2 ? y1 : y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
}

/** The size a drawing writes its anchor prices in, falling back to TradingView's own when it holds none. */
function readPricesFontSize(settings: SettingValues): number {
  const size = settings[PRICES_FONT_SIZE_INPUT_ID];
  return typeof size === 'number' && Number.isFinite(size) ? size : DEFAULT_PRICES_FONT_SIZE;
}

/** The channel's lines in pane CSS px; a line the pane cannot place is left out. */
function paneLinesOf(context: GeometricDrawingContext, lines: readonly ChannelLine[]): PaneLine[] {
  return lines.flatMap(({ edge, style }): PaneLine[] => {
    const segment = paneSegmentOf(context.host.geometry, edge);
    return segment === null ? [] : [{ segment, style }];
  });
}

/** One channel line, cut to the plot area and reached past its ends by the channel's own switches. */
function paintChannelLine(target: ChartDrawingPaintTarget, channel: PaneChannel, line: PaneLine): void {
  const { x1, y1, x2, y2 } = line.segment;
  const clipped = clipLineToRect(x1, y1, x2, y2, channel.pane, channel.extendLeft, channel.extendRight);
  if (clipped !== null) {
    drawStyledSegment(target.context, clipped.x1, clipped.y1, clipped.x2, clipped.y2, line.style);
  }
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

/** Whether a pane point selects the channel: on one of the lines it strokes, or inside the band they enclose. */
function nearChannel(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  band: ChannelBand,
  lines: ChannelLineRows,
): boolean {
  const channel = paneChannelOf(context, band);
  if (channel === null) {
    return false;
  }
  const onLine = paneLinesOf(context, lines.linesOf(context.settings, band)).some(({ segment }) =>
    nearStrokedLine(x, y, segment, channel),
  );
  return onLine || pointInPolygon(x, y, channel.band);
}

/** Whether the point lies within the hit tolerance of a stroked line, along the reach the channel's ends have. */
function nearStrokedLine(x: number, y: number, segment: PaneSegment, channel: PaneChannel): boolean {
  const { x1, y1, x2, y2 } = segment;
  return distanceToLine(x, y, x1, y1, x2, y2, channel.extendLeft, channel.extendRight) <= HIT_TOLERANCE_PX;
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
