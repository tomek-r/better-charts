import type { TimeModel } from '../../chart/engine/bars/timeModel';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartToolGeometry, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import {
  screenPointOf,
  slotOrZeroOf,
  timePriceOf,
  type GeometricAnchor,
  type TimePriceAnchor,
} from '../geometry/anchorPoint';
import type { PanePoint } from '../geometry/lineGeometry';
import { readLineStyle, TEXT_FONT_SIZE_OPTIONS } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { anchorPlacementsOf, completeAnchorsOf, FIB_ANCHOR_KIND, pointsRuleOf } from '../fibonacci/fibLevelToolFactory';
import { fibToolPluginOf } from '../fibonacci/fibToolPlugin';
import {
  LINE_ICON_FRAME,
  readTextBold,
  readTextFontSize,
  readTextItalic,
  TEXT_BOLD_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../lines/lineSettings';
import { GANN_RAIL_GROUP, GannIconAnchors } from './gannFanPlugin';
import {
  gannSquareFigureOf,
  nearGannSquareFigure,
  paintGannSquareFigure,
  type GannSquareFigure,
} from './gannSquareFixedPlugin';
import {
  gannSquareCornersBetween,
  gannSquareLabelPlacementOf,
  type GannSquareCorners,
  type GannSquareLabelCorner,
  type GannSquareLabelPlacement,
  type GannSquareOrder,
} from './gannSquareGeometry';
import {
  GANN_SQUARE_LEVEL_ROWS,
  GANN_SQUARE_STYLES,
  readGannSquareSettings,
  type GannSquareLevel,
  type GannSquareSettings,
} from './gannSquareStyles';

/**
 * The Gann square: the figure of the Gann square fixed between two free anchors, whose end corner is the
 * second anchor itself after its last press squares it on the pane. A price per bar moves the end corner
 * from A's price, Reverse starts the figure at B, and three labels written outside the box read the price
 * difference, the bar count and the price per bar.
 */

/** The id the square registers under, which is also the tool id its drawing declares. */
const PLUGIN_ID = 'gannSquare';

/** How many anchors the square is placed from: the corner the figure starts at and the one it ends at. */
const POINT_COUNT = 2;

/** The number input that puts the end corner this many price units per bar from A's price. */
const PRICE_PER_BAR_INPUT_ID = 'pricePerBar';

/** The input that starts the figure at B and ends it at A. */
const REVERSE_INPUT_ID = 'reverse';

/** The switch that shows the three labels the square writes outside its box. */
const LABELS_INPUT_ID = 'labels';

/** The size the labels start at, in pane CSS px. */
const LABEL_FONT_SIZE = 12;

/** The most decimals a label writes: a ratio of two chart prices keeps seven. */
const LABEL_MAX_DECIMALS = 7;

/** The stored id of the handle that drags each anchor, in placement order. */
const HANDLE_A_ID = 'anchorA';
const HANDLE_B_ID = 'anchorB';

/** The last level row of the square, whose colour writes the labels while no level is shown. */
const LAST_LEVEL_ROW = GANN_SQUARE_LEVEL_ROWS[GANN_SQUARE_LEVEL_ROWS.length - 1];

/** The Inputs tab: the price per bar, Reverse and the labels the square writes. */
const GANN_SQUARE_TOOL_INPUTS: readonly SettingInputDefinition[] = [
  settingInput('float', PRICE_PER_BAR_INPUT_ID, 'Price per bar', 0, { minValue: 0 }),
  { kind: 'bool', id: REVERSE_INPUT_ID, title: 'Reverse', defaultValue: false },
  { kind: 'bool', id: LABELS_INPUT_ID, title: 'Labels', defaultValue: true },
  settingInput('int', TEXT_FONT_SIZE_INPUT_ID, 'Font Size', LABEL_FONT_SIZE, {
    options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
  }),
  { kind: 'bool', id: TEXT_BOLD_INPUT_ID, title: 'Bold', defaultValue: false },
  { kind: 'bool', id: TEXT_ITALIC_INPUT_ID, title: 'Italic', defaultValue: false },
];

/** How the square writes its labels: whether they show, their font and the colour of its last level. */
export interface GannSquareLabelSettings {
  readonly showLabels: boolean;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;
}

/** What one Gann square reads of its stored values: its figure, its price per bar, its order and its labels. */
export interface GannSquarePluginSettings {
  readonly figure: GannSquareSettings;
  readonly pricePerBar: number;
  readonly order: GannSquareOrder;
  readonly labels: GannSquareLabelSettings;
}

/** The two anchors of one Gann square as the drawing stores them, in placement order. */
export interface GannSquareAnchorPair {
  readonly anchorA: TimePriceAnchor;
  readonly anchorB: TimePriceAnchor;
}

/** The pane a Gann square places its corners and figure through: its geometry and its bars. */
export interface GannSquarePane {
  readonly geometry: ChartToolGeometry;
  readonly barSeries: TimeModel;
}

/** The three texts a Gann square writes outside its box. */
export interface GannSquareLabelTexts {
  readonly priceDifference: string;
  readonly barCount: string;
  readonly pricePerBar: string;
}

/** The prices one square's label texts are measured from, and the bars between its anchors. */
export interface GannSquareLabelMeasure {
  readonly startPrice: number;
  readonly endPrice: number;
  readonly bars: number;
}

/** The two anchor prices of one square, the bars between them and its price-per-bar input. */
export interface GannSquarePriceMeasure {
  readonly priceA: number;
  readonly priceB: number;
  readonly bars: number;
  readonly pricePerBar: number;
}

/** One label the square writes outside its box: its text, the colour it writes in and where it stands. */
export interface GannSquareLabel extends GannSquareLabelPlacement {
  readonly text: string;
  readonly color: string;
}

/** Everything one Gann square draws and writes, from its anchors, its settings and the pane. */
export interface GannSquareLayout {
  /** The corners of the figure, ordered from the corner it starts at to the corner it ends at. */
  readonly corners: GannSquareCorners;
  /** The anchor A its handle drags, in pane CSS px. */
  readonly pointA: PanePoint;
  /** The anchor B as its price-per-bar rule places it, in pane CSS px. */
  readonly pointB: PanePoint;
  readonly figure: GannSquareFigure;
  readonly texts: GannSquareLabelTexts;
  readonly labels: readonly GannSquareLabel[];
}

/** Reads one Gann square's stored values into what its paint, hit test, handles and labels draw with. */
export function readGannSquarePluginSettings(settings: SettingValues): GannSquarePluginSettings {
  const figure = readGannSquareSettings(settings);
  return {
    figure,
    pricePerBar: readPricePerBar(settings),
    order: settings[REVERSE_INPUT_ID] === true ? 'fromB' : 'fromA',
    labels: {
      showLabels: settings[LABELS_INPUT_ID] !== false,
      fontSize: readTextFontSize(settings),
      bold: readTextBold(settings),
      italic: readTextItalic(settings),
      color: labelColorOf(figure.levels, settings),
    },
  };
}

/** The price per bar the drawing reads: a positive number moves B's price, 0 draws B as it stands. */
function readPricePerBar(settings: SettingValues): number {
  const value = settings[PRICE_PER_BAR_INPUT_ID];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** The colour the labels write in: the last level the square shows, else the colour of its last level row. */
function labelColorOf(levels: readonly GannSquareLevel[], settings: SettingValues): string {
  const lastShown = levels[levels.length - 1];
  return lastShown === undefined ? readLineStyle(settings, LAST_LEVEL_ROW.id).color : lastShown.color;
}

/** How many whole bars lie between the two anchors of one drawing, each anchor counted on its own bar. */
export function gannSquareBarsOf(barSeries: TimeModel, timeA: number, timeB: number): number {
  const slotA = Math.round(slotOrZeroOf(barSeries, timeA));
  const slotB = Math.round(slotOrZeroOf(barSeries, timeB));
  return Math.abs(slotB - slotA);
}

/**
 * The price anchor B takes: its own while the price-per-bar input is 0, otherwise A's price plus or minus
 * the bars between the anchors times the price per bar, on the side B sits of A.
 */
export function gannSquareEndPriceOf(measure: GannSquarePriceMeasure): number {
  if (measure.pricePerBar <= 0) {
    return measure.priceB;
  }
  const side = measure.priceB >= measure.priceA ? 1 : -1;
  return measure.priceA + side * measure.bars * measure.pricePerBar;
}

/** The three texts one square writes: its price difference, its bar count and its price per bar. */
export function gannSquareLabelTextsOf(measure: GannSquareLabelMeasure): GannSquareLabelTexts {
  const difference = measure.endPrice - measure.startPrice;
  return {
    priceDifference: formatLabelNumber(difference),
    barCount: formatLabelNumber(measure.bars),
    pricePerBar: formatLabelNumber(measure.bars === 0 ? 0 : difference / measure.bars),
  };
}

/** A label's number with at most seven decimals and no trailing zeros. */
function formatLabelNumber(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '0';
  }
  return value.toFixed(LABEL_MAX_DECIMALS).replace(/\.?0+$/, '');
}

/**
 * Everything one Gann square draws and writes, or null while the pane cannot place its anchors or the end
 * corner its price-per-bar rule names.
 */
export function gannSquareLayoutOf(
  anchors: GannSquareAnchorPair,
  settings: GannSquarePluginSettings,
  pane: GannSquarePane,
): GannSquareLayout | null {
  const pointA = screenPointOf(pane.geometry, anchors.anchorA, FIB_ANCHOR_KIND);
  const pointB = screenPointOf(pane.geometry, anchors.anchorB, FIB_ANCHOR_KIND);
  if (pointA === null || pointB === null) {
    return null;
  }
  const bars = gannSquareBarsOf(pane.barSeries, anchors.anchorA.timeMs, anchors.anchorB.timeMs);
  const priceB = gannSquareEndPriceOf({
    priceA: anchors.anchorA.price,
    priceB: anchors.anchorB.price,
    bars,
    pricePerBar: settings.pricePerBar,
  });
  const endCornerB = { x: pointB.x, y: pane.geometry.priceToY(priceB) };
  if (!Number.isFinite(endCornerB.y)) {
    return null;
  }
  const corners = gannSquareCornersBetween(pointA, endCornerB, settings.order);
  const prices = labelPricesOf(anchors, priceB, settings.order);
  const texts = gannSquareLabelTextsOf({ ...prices, bars });
  return {
    corners,
    pointA,
    pointB: endCornerB,
    figure: gannSquareFigureOf(corners, settings.figure),
    texts,
    labels: labelsOf(corners, texts, settings.labels.color),
  };
}

/** The start and end prices of the figure: A to B normally, B to A while the square is reversed. */
function labelPricesOf(
  anchors: GannSquareAnchorPair,
  priceB: number,
  order: GannSquareOrder,
): Pick<GannSquareLabelMeasure, 'startPrice' | 'endPrice'> {
  if (order === 'fromB') {
    return { startPrice: priceB, endPrice: anchors.anchorA.price };
  }
  return { startPrice: anchors.anchorA.price, endPrice: priceB };
}

/** The three labels of one square: the difference, the bar count and the price per bar outside its corners. */
function labelsOf(corners: GannSquareCorners, texts: GannSquareLabelTexts, color: string): GannSquareLabel[] {
  return [
    labelAtCorner(corners, 'startTimeEndPrice', texts.priceDifference, color),
    labelAtCorner(corners, 'endTimeStartPrice', texts.barCount, color),
    labelAtCorner(corners, 'endCorner', texts.pricePerBar, color),
  ];
}

/** One label standing outside its corner of the box in the colour the square writes its labels in. */
function labelAtCorner(
  corners: GannSquareCorners,
  corner: GannSquareLabelCorner,
  text: string,
  color: string,
): GannSquareLabel {
  return { text, color, ...gannSquareLabelPlacementOf(corners, corner) };
}

/** The anchors of one drawing as its figure reads them, or null while its anchors are not placed. */
function gannSquareLayoutAt(
  context: GeometricDrawingContext,
  settings: GannSquarePluginSettings,
): GannSquareLayout | null {
  const anchors = completeAnchorsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return null;
  }
  return gannSquareLayoutOf({ anchorA: anchors[0], anchorB: anchors[1] }, settings, {
    geometry: context.host.geometry,
    barSeries: context.host.barSeries,
  });
}

/** Paints one Gann square: its figure, then the labels it writes outside the box while its switch is on. */
function paintGannSquareTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readGannSquarePluginSettings(context.settings);
  const layout = gannSquareLayoutAt(context, settings);
  if (layout === null) {
    return;
  }
  paintGannSquareFigure(target, layout.figure, settings.figure.ringOpacityPercent);
  if (settings.labels.showLabels) {
    paintGannSquareLabels(target.context, layout.labels, settings.labels);
  }
}

/** Writes every label in the colour of the last level, at the size, weight and slant its inputs ask for. */
function paintGannSquareLabels(
  ctx: CanvasRenderingContext2D,
  labels: readonly GannSquareLabel[],
  labelSettings: GannSquareLabelSettings,
): void {
  ctx.save();
  ctx.font = gannLabelFontOf(labelSettings);
  for (const label of labels) {
    ctx.fillStyle = label.color;
    ctx.textAlign = label.textAlign;
    ctx.textBaseline = label.textBaseline;
    ctx.fillText(label.text, label.x, label.y);
  }
  ctx.restore();
}

/** The canvas font of the square's labels at the size, weight and slant its inputs ask for. */
function gannLabelFontOf({ fontSize, bold, italic }: GannSquareLabelSettings): string {
  const slant = italic ? 'italic ' : '';
  const weight = bold ? '700' : '400';
  return `${slant}${weight} ${fontSize}px system-ui, sans-serif`;
}

/** Whether a pane point selects the square: on a line or an arc of its figure, or in a ring behind them. */
function hitGannSquareTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readGannSquarePluginSettings(context.settings);
  const layout = gannSquareLayoutAt(context, settings);
  return layout !== null && nearGannSquareFigure(x, y, layout.figure);
}

/** One anchor handle of the square: it drags its anchor and keeps the square's price per bar under Shift. */
function squareHandleOf(id: string, index: number, at: { readonly x: number; readonly y: number }): GeometricHandle {
  return { ...anchorDragHandle(id, index, at), shiftDragTarget: shiftSquareDragTarget(index) };
}

/** One handle per anchor, each sitting where the price-per-bar rule puts its anchor. */
function gannSquareHandlesOf(context: GeometricDrawingContext): GeometricHandle[] {
  const settings = readGannSquarePluginSettings(context.settings);
  const layout = gannSquareLayoutAt(context, settings);
  if (layout === null) {
    return [];
  }
  return [squareHandleOf(HANDLE_A_ID, 0, layout.pointA), squareHandleOf(HANDLE_B_ID, 1, layout.pointB)];
}

/**
 * The anchors a Gann square holds once its last press is released: B's price is moved so the box is square
 * on the pane, its height as long as its width on the side of A the press was. Two presses on one bar stay
 * as they were pressed.
 */
function completeGannSquareAnchors(host: ChartToolHost, anchors: readonly GeometricAnchor[]): GeometricAnchor[] | null {
  if (anchors.length < POINT_COUNT) {
    return null;
  }
  const anchorA = timePriceOf(anchors[0]);
  const anchorB = timePriceOf(anchors[1]);
  if (anchorA === undefined || anchorB === undefined) {
    return null;
  }
  const bars = gannSquareBarsOf(host.barSeries, anchorA.timeMs, anchorB.timeMs);
  if (bars === 0) {
    return [...anchors];
  }
  const pointA = screenPointOf(host.geometry, anchorA, FIB_ANCHOR_KIND);
  const pointB = screenPointOf(host.geometry, anchorB, FIB_ANCHOR_KIND);
  if (pointA === null || pointB === null) {
    return null;
  }
  const side = pointB.y >= pointA.y ? 1 : -1;
  const price = host.geometry.yToPrice(pointA.y + side * Math.abs(pointB.x - pointA.x));
  if (!Number.isFinite(price)) {
    return null;
  }
  return [anchors[0], { ...anchorB, price }];
}

/**
 * The Shift rule of the square's handle at `anchorIndex`: the pointer's bar, at the other anchor's price plus
 * or minus the bars between them times the price per bar the drag began with, on the side the pointer sits
 * of that anchor. Null while the drag began on one bar, which has no price per bar to keep.
 */
function shiftSquareDragTarget(anchorIndex: number): NonNullable<GeometricHandle['shiftDragTarget']> {
  return (pointer, startAnchors, host) => {
    const otherIndex = anchorIndex === 0 ? 1 : 0;
    const pointed = timePriceOf(pointer);
    const draggedStart = timePriceOf(startAnchors[anchorIndex]);
    const otherStart = timePriceOf(startAnchors[otherIndex]);
    if (pointed === undefined || draggedStart === undefined || otherStart === undefined) {
      return null;
    }
    const pressedBars = gannSquareBarsOf(host.barSeries, draggedStart.timeMs, otherStart.timeMs);
    if (pressedBars === 0) {
      return null;
    }
    const pricePerBar = Math.abs(otherStart.price - draggedStart.price) / pressedBars;
    const bars = gannSquareBarsOf(host.barSeries, pointed.timeMs, otherStart.timeMs);
    const side = pointed.price >= otherStart.price ? 1 : -1;
    return { timeMs: pointed.timeMs, price: otherStart.price + side * bars * pricePerBar };
  };
}

/** The rail glyph: the square its two anchors span, with its grid and the diagonal between the corners. */
const GANN_SQUARE_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M3 22 L23 22 L23 2 L3 2 Z" />
      <path d="M3 12 H23" />
      <path d="M13 2 V22" />
      <path d="M3 22 L23 2" />
      <GannIconAnchors start={{ x: 3, y: 22 }} end={{ x: 23, y: 2 }} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The geometric drawing spec of the square: its rules, paint, hit test, anchor completion and handles. */
const GANN_SQUARE_TOOL_SPEC: GeometricToolSpec = {
  toolId: PLUGIN_ID,
  anchorKind: FIB_ANCHOR_KIND,
  pointCount: POINT_COUNT,
  rules: {
    inputs: GANN_SQUARE_TOOL_INPUTS,
    styles: GANN_SQUARE_STYLES,
    points: pointsRuleOf(POINT_COUNT),
  },
  paint: paintGannSquareTool,
  hitTest: hitGannSquareTool,
  completeAnchors: completeGannSquareAnchors,
  handlesFor: gannSquareHandlesOf,
};

/**
 * The Gann square tool: two anchors, the square whose corners they become, its figure of levels, fan lines
 * and arcs, and the price difference, bar count and price per bar it writes outside its box.
 */
export const gannSquarePlugin: ChartToolPlugin<'gannSquare'> = {
  ...fibToolPluginOf({
    id: PLUGIN_ID,
    label: 'Gann square',
    icon: GANN_SQUARE_ICON,
    inputs: GANN_SQUARE_TOOL_INPUTS,
    styles: GANN_SQUARE_STYLES,
    points: GANN_SQUARE_TOOL_SPEC.rules.points,
    toolClass: pointDrawingToolOf(GANN_SQUARE_TOOL_SPEC),
  }),
  railGroup: GANN_RAIL_GROUP,
};
