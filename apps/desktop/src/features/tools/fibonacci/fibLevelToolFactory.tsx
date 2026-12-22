import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf, timePriceOf } from '../geometry/anchorPoint';
import { drawStyledSegment } from '../geometry/canvasDraw';
import { everyLineSettingsOf } from '../geometry/everyLineSettings';
import { nearSegment, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { extendInputs, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBox,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { EXTEND_LEFT_INPUT_ID, EXTEND_RIGHT_INPUT_ID, readSwitch } from '../lines/lineSettings';
import {
  fibLevelTextParts,
  nearFibLevels,
  paintFibLevels,
  type FibLevelsOptions,
  type FibLevelSpan,
  type PaneFibLevel,
} from './fibLevelLines';
import { hoveredFibLevelPartAt, paintedFibLevelTextPartAt, type FibLevelTextPart } from './fibLevelSegments';
import { levelTextBoxHolds, type LevelTextBox } from './fibLevelText';
import {
  FIB_COLOR_STYLES,
  FIB_LABEL_STYLES,
  FIB_LEVEL_STROKE_STYLES,
  FIB_LEVEL_TEXT_STYLES,
  FIB_TEXT_LEVEL_STYLES,
  FIB_TREND_LINE_STYLE,
  readFibLevelSettings,
  type FibLevel,
  type FibLevelSettings,
} from './fibLevels';

/**
 * The factory every Fibonacci level tool is built through. A tool declares only what it decides itself —
 * its identity, how many anchors it places, the trend line segments it strokes, the two anchors its span
 * runs between and how one of its ratios becomes a value from the anchors' prices or pane rows — and gets
 * the shared rail group, Inputs rows, Style rows, toolbar style, span, levels, paint, hit test and handles.
 */

/** The rail group the Fibonacci tools share: Fibonacci and Gann tools, in their own section. */
export const FIB_RAIL_GROUP = { id: 'fibGann', label: 'Fibonacci and Gann tools', section: 'Fibonacci' } as const;

/** The stored ids of the two switches every level tool keeps beside the shared Extend switches. */
const REVERSE_INPUT_ID = 'reverse';
const LOG_LEVELS_INPUT_ID = 'logLevels';

/** The pane's left edge, in pane CSS px, which Extend left reaches. */
const PANE_LEFT_EDGE_X = 0;

/** The handle id of each anchor, in placement order. */
const ANCHOR_HANDLE_IDS = ['anchorA', 'anchorB', 'anchorC'] as const;

/** What every anchor holds: one time and one price, placed on bar slots. */
export const FIB_ANCHOR_KIND = 'timePrice' as const;

/** The anchors Reverse swaps: the pair a level's ratio measures between, while any later anchor stays put. */
const REVERSED_ANCHOR_COUNT = 2;

/** The Inputs tab: how far the levels reach, which way the ratios run and whether they follow the log scale. */
const FIB_INPUTS: readonly SettingInputDefinition[] = [
  ...extendInputs(),
  settingInput('bool', REVERSE_INPUT_ID, 'Reverse', false),
  settingInput('bool', LOG_LEVELS_INPUT_ID, 'Fib levels based on log scale', false),
];

/** The Style tab: the trend line, the levels with their text, their stroke, colours and labels. */
const FIB_STYLES: readonly SettingStyleDefinition[] = [
  FIB_TREND_LINE_STYLE,
  ...FIB_TEXT_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  ...FIB_COLOR_STYLES,
  ...FIB_LABEL_STYLES,
  ...FIB_LEVEL_TEXT_STYLES,
];

/** The two anchor indices a stretch joins: the ends of one trend segment, or of the span the levels cover. */
export type FibAnchorPair = readonly [from: number, to: number];

/** How one ratio becomes a level's value from the anchors' prices or their pane rows, in placement order. */
export type FibLevelValueOf = (ratio: number, anchorValues: readonly number[]) => number;

/** What one Fibonacci level tool declares itself: its identity and the geometry only it decides. */
export interface FibLevelToolSpec<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** The shortcut that picks the tool, left out by a tool the rail offers without one. */
  readonly shortcut?: { readonly code: string; readonly key: string };
  /** How many anchors one drawing places, which is also how many handles it offers. */
  readonly pointCount: number;
  /** The anchor pairs the trend line joins, stroked in this order. */
  readonly trendSegments: readonly FibAnchorPair[];
  /** The two anchors the levels span between, from the smaller to the larger of their x ends. */
  readonly spanAnchors: FibAnchorPair;
  /** How a ratio becomes a level's value from the anchors' prices or pane rows. */
  readonly levelValueOf: FibLevelValueOf;
}

/** The switches the Inputs tab stores, read into what a paint and a hit test ask for. */
interface FibInputs {
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
  readonly reverse: boolean;
  readonly logLevels: boolean;
}

/** One placed anchor in both the units the levels read: the time it holds, its price and where the pane puts it. */
export interface FibAnchor {
  readonly timeMs: number;
  readonly price: number;
  readonly point: PanePoint;
}

/** The price scale's geometry: the row a price sits at and the price a row holds. */
type PaneGeometry = ChartToolHost['geometry'];

/** The levels one drawing places and the options they paint and hit-test with. */
interface FibLevelPlacement {
  readonly levels: readonly PaneFibLevel[];
  readonly options: FibLevelsOptions;
}

/** Everything one level is read from: the anchors it measures between, the switches and the price scale. */
interface FibLevelReading {
  readonly anchors: readonly FibAnchor[];
  readonly inputs: FibInputs;
  readonly geometry: PaneGeometry;
  readonly levelValueOf: FibLevelValueOf;
}

/**
 * The plugin of one Fibonacci level tool: the rail group, the Inputs and Style rows, the toolbar style and
 * the tool class that paints, hit-tests and edits the drawing the declaration describes.
 */
export function fibLevelToolPluginOf<T extends string>(spec: FibLevelToolSpec<T>): ChartToolPlugin<T> {
  const toolSpec = geometricSpecOf(spec);
  return {
    id: spec.id,
    label: spec.label,
    icon: spec.icon,
    railGroup: FIB_RAIL_GROUP,
    ...(spec.shortcut === undefined ? {} : { shortcut: spec.shortcut }),
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: { everyLine: everyLineSettingsOf(FIB_STYLES) },
    inputs: toolSpec.rules.inputs,
    styles: toolSpec.rules.styles,
    points: toolSpec.rules.points,
    toolClass: pointDrawingToolOf(toolSpec),
  };
}

/** The geometric drawing spec of one declaration: its rules, its paint, its hit test and its handles. */
function geometricSpecOf(spec: FibLevelToolSpec): GeometricToolSpec {
  return {
    toolId: spec.id,
    pointCount: spec.pointCount,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: FIB_INPUTS, styles: FIB_STYLES, points: pointsRuleOf(spec.pointCount) },
    paint: (target, context) => paintFibLevelTool(target, context, spec),
    hitTest: (x, y, context) => hitFibLevelTool(x, y, context, spec),
    textBoxAt: (x, y, context) => fibLevelTextBoxAt(x, y, context, spec),
    hoverPartAt: (x, y, context) => hoverFibLevelPart(x, y, context, spec),
    handlesFor: (context) => fibAnchorHandlesOf(context, spec.pointCount),
  };
}

/** The point rule of a tool that places `pointCount` time-and-price anchors, on bar slots. */
export function pointsRuleOf(pointCount: number): ChartDrawingPointRule {
  return { min: pointCount, max: pointCount, anchor: FIB_ANCHOR_KIND, timeCoordinate: 'bar' };
}

/** Paints one drawing: each trend segment its anchors place, then its levels with their bands and labels. */
function paintFibLevelTool(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  spec: FibLevelToolSpec,
): void {
  const settings = readFibLevelSettings(context.settings, FIB_TEXT_LEVEL_STYLES);
  const anchors = anchorPlacementsOf(context, spec.pointCount);
  paintFibTrendSegments(target, anchors, spec.trendSegments, settings.trendLine);
  const placement = levelPlacementOf(context, anchors, settings, spec);
  if (placement === null) {
    return;
  }
  paintFibLevels(target, placement.levels, placement.options);
}

/** Whether a pane point selects the drawing: on a trend segment, on a level line or inside a shaded band. */
function hitFibLevelTool(x: number, y: number, context: GeometricDrawingContext, spec: FibLevelToolSpec): boolean {
  const settings = readFibLevelSettings(context.settings, FIB_TEXT_LEVEL_STYLES);
  const anchors = anchorPlacementsOf(context, spec.pointCount);
  if (settings.trendLine.visible && nearFibTrendSegments(x, y, anchors, spec.trendSegments)) {
    return true;
  }
  const placement = levelPlacementOf(context, anchors, settings, spec);
  if (placement === null) {
    return false;
  }
  return nearFibLevels(x, y, placement.levels, placement.options);
}

/** Everything the level text hover and press read: the level settings and the placed levels. */
interface FibLevelTextReading {
  readonly settings: FibLevelSettings;
  readonly placement: FibLevelPlacement;
}

/** The level settings and placement of one drawing, or null while its text is off or its levels cannot place. */
function fibLevelTextReadingOf(context: GeometricDrawingContext, spec: FibLevelToolSpec): FibLevelTextReading | null {
  const settings = readFibLevelSettings(context.settings, FIB_TEXT_LEVEL_STYLES);
  if (!settings.levelText.showText) {
    return null;
  }
  const anchors = anchorPlacementsOf(context, spec.pointCount);
  const placement = levelPlacementOf(context, anchors, settings, spec);
  return placement === null ? null : { settings, placement };
}

/** The shown level the pointer rests on: near its line or inside its text box, on a selected drawing. */
function hoverFibLevelPart(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  spec: FibLevelToolSpec,
): string | null {
  if (context.selected !== true) {
    return null;
  }
  const reading = fibLevelTextReadingOf(context, spec);
  if (reading === null) {
    return null;
  }
  const parts = fibLevelTextParts(reading.placement.levels, reading.placement.options);
  return hoveredFibLevelPartAt(x, y, parts)?.levelId ?? null;
}

/** The text box the pointer is on: a painted level text, or the cue of the empty level under it. */
function fibLevelTextBoxAt(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  spec: FibLevelToolSpec,
): GeometricTextBox | null {
  const reading = fibLevelTextReadingOf(context, spec);
  if (reading === null) {
    return null;
  }
  const parts = fibLevelTextParts(reading.placement.levels, reading.placement.options);
  const fontSize = reading.settings.labels.fontSize;
  const painted = paintedFibLevelTextPartAt(x, y, parts);
  if (painted !== null && painted.box !== null) {
    return levelTextEditing(context, painted) ? null : levelTextBoxOfPart(painted, painted.box, fontSize);
  }
  if (context.selected !== true) {
    return null;
  }
  const hovered = hoveredFibLevelPartAt(x, y, parts);
  if (hovered === null || !hovered.isCue || hovered.box === null) {
    return null;
  }
  if (!levelTextBoxHolds(hovered.box, x, y)) {
    return null;
  }
  return levelTextEditing(context, hovered) ? null : levelTextBoxOfPart(hovered, hovered.box, fontSize);
}

/** Whether the app's editor holds the text of one level right now. */
function levelTextEditing(context: GeometricDrawingContext, part: FibLevelTextPart): boolean {
  return context.isEditingTextKey?.(part.textKey) === true;
}

/** The press box of one level text or cue, with the setting its edit writes and the text it holds now. */
function levelTextBoxOfPart(part: FibLevelTextPart, box: LevelTextBox, fontSize: number): GeometricTextBox {
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    textKey: part.textKey,
    currentText: part.storedText,
    fontSize,
  };
}

/** One handle on each placed anchor, each dragging that anchor alone. */
export function fibAnchorHandlesOf(context: GeometricDrawingContext, pointCount: number): GeometricHandle[] {
  const anchors = completeAnchorsOf(anchorPlacementsOf(context, pointCount));
  if (anchors === null) {
    return [];
  }
  return anchors.map((anchor, index) => anchorDragHandle(ANCHOR_HANDLE_IDS[index], index, anchor.point));
}

/** The anchors placed so far, in placement order; an anchor not placed or off the pane reads null. */
export function anchorPlacementsOf(context: GeometricDrawingContext, pointCount: number): Array<FibAnchor | null> {
  const anchors: Array<FibAnchor | null> = [];
  for (let index = 0; index < pointCount; index += 1) {
    anchors.push(anchorPlacementOf(context, index));
  }
  return anchors;
}

/** One placed anchor as the tool reads it, or null while the anchor or the pane cannot place it. */
function anchorPlacementOf(context: GeometricDrawingContext, index: number): FibAnchor | null {
  if (index >= context.anchors.length) {
    return null;
  }
  const anchor = timePriceOf(context.anchors[index]);
  if (anchor === undefined) {
    return null;
  }
  const point = screenPointOf(context.host.geometry, anchor, FIB_ANCHOR_KIND);
  if (point === null) {
    return null;
  }
  return { timeMs: anchor.timeMs, price: anchor.price, point };
}

/** Every anchor of the drawing on the pane, or null while any of them is still missing or off it. */
export function completeAnchorsOf(anchors: readonly (FibAnchor | null)[]): FibAnchor[] | null {
  if (!anchors.every(isPlacedAnchor)) {
    return null;
  }
  return anchors.filter(isPlacedAnchor);
}

/** Whether an anchor stands on the pane: one still missing or off it has no pane point. */
function isPlacedAnchor(anchor: FibAnchor | null): anchor is FibAnchor {
  return anchor !== null;
}

/** Strokes each trend segment both its anchors place, in the style the Style tab gives the trend line. */
export function paintFibTrendSegments(
  target: ChartDrawingPaintTarget,
  anchors: readonly (FibAnchor | null)[],
  segments: readonly FibAnchorPair[],
  style: LineDrawStyle,
): void {
  for (const segment of placedSegmentsOf(anchors, segments)) {
    drawStyledSegment(target.context, segment.x1, segment.y1, segment.x2, segment.y2, style);
  }
}

/** Whether a pane point lies on any trend segment both its anchors place. */
export function nearFibTrendSegments(
  x: number,
  y: number,
  anchors: readonly (FibAnchor | null)[],
  segments: readonly FibAnchorPair[],
): boolean {
  return placedSegmentsOf(anchors, segments).some((segment) => nearSegment(x, y, segment));
}

/** The trend line segments whose two anchors both stand on the pane, in the order they are stroked. */
function placedSegmentsOf(anchors: readonly (FibAnchor | null)[], segments: readonly FibAnchorPair[]): PaneSegment[] {
  const placed: PaneSegment[] = [];
  for (const [fromIndex, toIndex] of segments) {
    const from = anchors[fromIndex];
    const to = anchors[toIndex];
    if (from === null || to === null) {
      continue;
    }
    placed.push({ x1: from.point.x, y1: from.point.y, x2: to.point.x, y2: to.point.y });
  }
  return placed;
}

/**
 * The levels one drawing places and the options they paint and hit-test with, or null while any of its
 * anchors is still missing or off the pane.
 */
function levelPlacementOf(
  context: GeometricDrawingContext,
  anchors: readonly (FibAnchor | null)[],
  settings: FibLevelSettings,
  spec: FibLevelToolSpec,
): FibLevelPlacement | null {
  const placed = completeAnchorsOf(anchors);
  if (placed === null) {
    return null;
  }
  const inputs = fibInputsOf(context.settings);
  const geometry = context.host.geometry;
  const reading: FibLevelReading = { anchors: placed, inputs, geometry, levelValueOf: spec.levelValueOf };
  return {
    levels: paneFibLevelsOf(settings, reading),
    options: {
      span: fibSpanOf(placed, spec.spanAnchors, inputs, geometry.viewport().chartRect),
      stroke: settings.stroke,
      bandOpacityPercent: settings.bandOpacityPercent,
      labels: settings.labels,
      levelText: settings.levelText,
      digits: priceDigitsOf(context.host),
      interaction: {
        selected: context.selected,
        hoveredLevelId: context.hoveredPart,
        isEditingTextKey: context.isEditingTextKey,
      },
    },
  };
}

/** Every level the Style tab shows, placed on the pane at its ratio from the anchors. */
function paneFibLevelsOf(settings: FibLevelSettings, reading: FibLevelReading): PaneFibLevel[] {
  return settings.levels.map((level) => paneFibLevelOf(level, reading));
}

/**
 * One level's price and row: the price is read at the level's ratio from the anchors' prices and the row is
 * that price on the price scale; while the levels follow the log scale the ratio runs on the anchors' pane
 * rows instead and the price is then read back off them.
 */
function paneFibLevelOf(level: FibLevel, reading: FibLevelReading): PaneFibLevel {
  const { geometry } = reading;
  if (reading.inputs.logLevels) {
    const y = reading.levelValueOf(
      level.value,
      levelValuesOf(reading, (anchor) => anchor.point.y),
    );
    return paneFibLevelAt(level, geometry.yToPrice(y), y);
  }
  const price = reading.levelValueOf(
    level.value,
    levelValuesOf(reading, (anchor) => anchor.price),
  );
  return paneFibLevelAt(level, price, geometry.priceToY(price));
}

/** One level as the pane places it: the id of its row, its ratio, colour and own text, its price and its row. */
function paneFibLevelAt(level: FibLevel, price: number, y: number): PaneFibLevel {
  return { id: level.id, value: level.value, color: level.color, text: level.text, price, y };
}

/**
 * The anchors' prices or rows in placement order, with the two anchors Reverse swaps measured the other
 * way round, so a level's ratio runs from the other end of them.
 */
function levelValuesOf(reading: FibLevelReading, measureOf: (anchor: FibAnchor) => number): number[] {
  const values = reading.anchors.map(measureOf);
  if (!reading.inputs.reverse) {
    return values;
  }
  return [values[1], values[0], ...values.slice(REVERSED_ANCHOR_COUNT)];
}

/**
 * The stretch the levels span: from the smaller x of the two span anchors to the larger, out to a pane
 * edge on whichever side Extend reaches.
 */
function fibSpanOf(
  anchors: readonly FibAnchor[],
  spanAnchors: FibAnchorPair,
  inputs: FibInputs,
  pane: PaneSize,
): FibLevelSpan {
  const [fromIndex, toIndex] = spanAnchors;
  const fromAnchorX = anchors[fromIndex].point.x;
  const toAnchorX = anchors[toIndex].point.x;
  return {
    fromX: inputs.extendLeft ? PANE_LEFT_EDGE_X : Math.min(fromAnchorX, toAnchorX),
    toX: inputs.extendRight ? pane.width : Math.max(fromAnchorX, toAnchorX),
    extendLeft: inputs.extendLeft,
    extendRight: inputs.extendRight,
  };
}

/** The Inputs tab's switches as a paint and a hit test read them. */
function fibInputsOf(settings: SettingValues): FibInputs {
  return {
    extendLeft: readSwitch(settings, EXTEND_LEFT_INPUT_ID),
    extendRight: readSwitch(settings, EXTEND_RIGHT_INPUT_ID),
    reverse: readSwitch(settings, REVERSE_INPUT_ID),
    logLevels: readSwitch(settings, LOG_LEVELS_INPUT_ID),
  };
}

/** The decimals the labels write prices at: the pane's own digits, or the price scale's. */
export function priceDigitsOf(host: ChartToolHost): number | undefined {
  return host.panes?.ownDigits() ?? host.barSeries.pricePrecision;
}
