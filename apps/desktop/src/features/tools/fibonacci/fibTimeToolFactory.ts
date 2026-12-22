import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolGeometry } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { slotOrZeroOf, slotToTimeMs } from '../geometry/anchorPoint';
import { drawFillPolygon } from '../geometry/canvasDraw';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import {
  fibBandsOf,
  labelFontOf,
  nearFibLevelSegments,
  paintFibLevelSegment,
  type FibBandColorSide,
  type FibBandOptions,
  type PaneFibSegmentLevel,
} from './fibLevelSegments';
import {
  anchorPlacementsOf,
  completeAnchorsOf,
  FIB_ANCHOR_KIND,
  fibAnchorHandlesOf,
  paintFibTrendSegments,
  pointsRuleOf,
  type FibAnchor,
  type FibAnchorPair,
} from './fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  FIB_LEVEL_STROKE_DEFAULTS,
  fibBackgroundStyle,
  fibLevelLabel,
  fibLevelStyleRows,
  fibTimeLabelStyles,
  fibTrendLineStyle,
  type FibLabelSettings,
  type FibLevelRow,
  type FibLevelSettings,
} from './fibLevels';
import {
  fibTimeLabelPlacement,
  fibTimeLevelBar,
  fibTimeLevelSegment,
  type FibTimeLabelAnchor,
  type FibTimeMeasure,
  type FibTimeMeasureOf,
} from './fibTimePlacement';
import {
  fibStrokedLevelSettingsOf,
  fibToolPluginOf,
  nearFibTrendLine,
  type FibStrokedLevel,
  type FibStrokedLevelSettings,
} from './fibToolPlugin';

/**
 * The factory the two Fibonacci time tools are built through. A tool declares only what it decides
 * itself — its identity, how many anchors it places, the trend line segments it strokes, how its levels
 * are counted from the anchors' bars, the thickness and shading its Style tab starts with and the level
 * rows it lists — and gets the drawing that stands one vertical line on every shown level's bar: the
 * bands between neighbouring levels, the lines, their labels, the hit test and one handle per anchor.
 */

/** The band between two neighbouring time levels takes the later level's colour. */
const TIME_BAND_COLOR_SIDE: FibBandColorSide = 'higher';

/** A time tool has no Inputs of its own: no Extend, Reverse or log switch. */
const TIME_TOOL_INPUTS: readonly SettingInputDefinition[] = [];

/** One level row a time tool declares: its coefficient, the colour it paints and whether it starts shown. */
export interface FibTimeLevelRow {
  readonly value: number;
  readonly color: string;
  readonly visible: boolean;
}

/** One shown time level: the coefficient it sits at, its colour and the stroke its own row gives its line. */
export type FibTimeLevel = FibStrokedLevel;

/** What a Fibonacci time tool paints and hit-tests with, read from the drawing's stored style values. */
export type FibTimeSettings = FibStrokedLevelSettings;

/** One time level placed on the pane: the line it draws over the whole pane height, in its own stroke. */
interface PaneFibTimeLevel extends PaneFibSegmentLevel {
  readonly stroke: FibLevelSettings['stroke'];
}

/** The pane a drawing places its levels on: the geometry its bars stand at, the bars themselves and the height. */
interface TimePane {
  readonly geometry: ChartToolGeometry;
  readonly barSeries: TimeModel;
  readonly height: number;
}

/** What one Fibonacci time tool declares itself: its identity, geometry, style defaults and level rows. */
export interface FibTimeToolSpec<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** How many anchors one drawing places, which is also how many handles it offers. */
  readonly pointCount: number;
  /** The anchor pairs the trend line joins, stroked in this order. */
  readonly trendSegments: readonly FibAnchorPair[];
  /** How the bars the anchors stand on become the base bar and the unit a level is counted by. */
  readonly measure: FibTimeMeasureOf;
  /** The thickness the trend line starts at, in pane CSS px. */
  readonly trendLineWidth: number;
  /** Whether the bands start shaded in the Style tab. */
  readonly backgroundVisible: boolean;
  /** The level rows the Style tab lists, which are also the rows the shown levels are read from. */
  readonly levelRows: readonly FibTimeLevelRow[];
}

/** Everything one Fibonacci time tool is built from: its level styles, its Style tab and its plugin. */
export interface FibTimeTool<T extends string = string> {
  readonly levelStyles: readonly SettingStyleLevel[];
  readonly styles: readonly SettingStyleDefinition[];
  readonly plugin: ChartToolPlugin<T>;
}

/**
 * Builds one Fibonacci time tool from its declaration: the level styles its Style tab lists, the Style
 * tab itself and the plugin that paints, hit-tests and edits a drawing.
 */
export function fibTimeToolOf<T extends string>(spec: FibTimeToolSpec<T>): FibTimeTool<T> {
  const levelRows: readonly FibLevelRow[] = spec.levelRows.map((row) => ({
    ...row,
    ...FIB_LEVEL_STROKE_DEFAULTS,
  }));
  const levelStyles = fibLevelStyleRows(levelRows);
  const styles: readonly SettingStyleDefinition[] = [
    fibTrendLineStyle(spec.trendLineWidth),
    ...levelStyles,
    fibBackgroundStyle({ ...FIB_BACKGROUND_DEFAULTS, visible: spec.backgroundVisible }),
    ...fibTimeLabelStyles(),
  ];
  const plugin: ChartToolPlugin<T> = fibToolPluginOf<T>({
    id: spec.id,
    label: spec.label,
    icon: spec.icon,
    inputs: TIME_TOOL_INPUTS,
    styles,
    points: pointsRuleOf(spec.pointCount),
    toolClass: pointDrawingToolOf(timeToolSpecOf(spec, levelStyles, styles)),
  });
  return { levelStyles, styles, plugin };
}

/** The geometric drawing spec of one declaration: its rules, its paint, its hit test and its handles. */
function timeToolSpecOf<T extends string>(
  spec: FibTimeToolSpec<T>,
  levelStyles: readonly SettingStyleLevel[],
  styles: readonly SettingStyleDefinition[],
): GeometricToolSpec {
  return {
    toolId: spec.id,
    pointCount: spec.pointCount,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: TIME_TOOL_INPUTS, styles, points: pointsRuleOf(spec.pointCount) },
    paint: (target, context) => paintFibTimeTool(target, context, spec, levelStyles),
    hitTest: (x, y, context) => hitFibTimeTool(x, y, context, spec, levelStyles),
    handlesFor: (context) => fibAnchorHandlesOf(context, spec.pointCount),
  };
}

/**
 * The stored style values of one time drawing as a paint and a hit test read them: its trend line, the
 * levels its rows show with the stroke each declares, the band's strength and its labels.
 */
export function readFibTimeSettings(
  settings: SettingValues,
  levelStyles: readonly SettingStyleLevel[],
): FibTimeSettings {
  return fibStrokedLevelSettingsOf(settings, levelStyles);
}

/** How the bands between neighbouring time levels are shaded: each at the tool's opacity, in its later colour. */
export function fibTimeBandOptions(settings: FibTimeSettings): FibBandOptions {
  return { bandOpacityPercent: settings.bandOpacityPercent, bandColorSide: TIME_BAND_COLOR_SIDE };
}

/** Paints one drawing: its trend lines, then the bands, the level lines and the labels of its levels. */
function paintFibTimeTool(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  spec: FibTimeToolSpec,
  levelStyles: readonly SettingStyleLevel[],
): void {
  const settings = readFibTimeSettings(context.settings, levelStyles);
  const anchors = anchorPlacementsOf(context, spec.pointCount);
  paintFibTrendSegments(target, anchors, spec.trendSegments, settings.trendLine);
  const pane = timePaneOf(context);
  const levels = timeLevelsOf(anchors, settings, spec.measure, pane);
  if (levels === null) {
    return;
  }
  paintTimeBands(target, levels, settings);
  paintTimeLevels(target, levels, settings, pane.height);
}

/** Whether a pane point selects the drawing: on a trend segment, on a level line or inside a shaded band. */
function hitFibTimeTool(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  spec: FibTimeToolSpec,
  levelStyles: readonly SettingStyleLevel[],
): boolean {
  const settings = readFibTimeSettings(context.settings, levelStyles);
  const anchors = anchorPlacementsOf(context, spec.pointCount);
  if (nearFibTrendLine(x, y, anchors, spec.trendSegments, settings.trendLine)) {
    return true;
  }
  const levels = timeLevelsOf(anchors, settings, spec.measure, timePaneOf(context));
  if (levels === null) {
    return false;
  }
  return nearFibLevelSegments(x, y, levels, fibTimeBandOptions(settings));
}

/** The pane of one drawing, read once from its host. */
function timePaneOf(context: GeometricDrawingContext): TimePane {
  const geometry = context.host.geometry;
  return { geometry, barSeries: context.host.barSeries, height: geometry.viewport().chartRect.height };
}

/** One drawing's levels placed on the pane, or null while its anchors cannot place them. */
function timeLevelsOf(
  anchors: readonly (FibAnchor | null)[],
  settings: FibTimeSettings,
  measureOf: FibTimeMeasureOf,
  pane: TimePane,
): PaneFibTimeLevel[] | null {
  const placed = completeAnchorsOf(anchors);
  if (placed === null) {
    return null;
  }
  const measure = measureOf(placed.map((anchor) => barOfAnchor(pane.barSeries, anchor)));
  if (measure === null) {
    return null;
  }
  const levels: PaneFibTimeLevel[] = [];
  for (const level of settings.levels) {
    const placedLevel = paneTimeLevelOf(level, measure, pane);
    if (placedLevel !== null) {
      levels.push(placedLevel);
    }
  }
  return levels;
}

/** The whole bar an anchor stands on: the bar slot its time falls on, rounded to the nearest bar. */
function barOfAnchor(barSeries: TimeModel, anchor: FibAnchor): number {
  return Math.round(slotOrZeroOf(barSeries, anchor.timeMs));
}

/** One level's line over the whole pane height at the x its bar stands at, or null off the chart. */
function paneTimeLevelOf(level: FibTimeLevel, measure: FibTimeMeasure, pane: TimePane): PaneFibTimeLevel | null {
  const x = barXOf(pane, fibTimeLevelBar(level.value, measure));
  if (x === null) {
    return null;
  }
  return {
    id: level.id,
    value: level.value,
    color: level.color,
    stroke: level.stroke,
    segment: fibTimeLevelSegment(x, pane.height),
  };
}

/** The pane x one bar stands at, or null while the chart cannot place that bar. */
function barXOf(pane: TimePane, bar: number): number | null {
  const x = pane.geometry.timeToX(slotToTimeMs(pane.barSeries, bar));
  return Number.isFinite(x) ? x : null;
}

/** Fills the band between each two neighbouring levels in the later level's colour. */
function paintTimeBands(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibTimeLevel[],
  settings: FibTimeSettings,
): void {
  for (const band of fibBandsOf(levels, fibTimeBandOptions(settings))) {
    drawFillPolygon(target.context, band.quad, band.color);
  }
}

/** Paints every level's line in its own stroke and colour, then the label each of those lines carries. */
function paintTimeLevels(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibTimeLevel[],
  settings: FibTimeSettings,
  paneHeight: number,
): void {
  target.context.save();
  target.context.font = labelFontOf(settings.labels.fontSize);
  for (const level of levels) {
    paintTimeLevel(target, level, settings.labels, paneHeight);
  }
  target.context.restore();
}

/** Paints one level's line, cut where a centred label sits on it, and writes that label in the level's colour. */
function paintTimeLevel(
  target: ChartDrawingPaintTarget,
  level: PaneFibTimeLevel,
  labels: FibLabelSettings,
  paneHeight: number,
): void {
  const text = fibTimeLabelText(level.value, labels);
  const labelWidth = target.context.measureText(text).width;
  const placement = fibTimeLabelPlacement(level.segment.x1, paneHeight, labels, labelWidth);
  for (const run of placement.lineRuns) {
    paintFibLevelSegment(target, run, level.color, level.stroke);
  }
  paintTimeLabel(target, level.color, text, placement.anchor);
}

/** Writes one level's label in its colour at the point it was placed at, and nothing while it has no text. */
function paintTimeLabel(
  target: ChartDrawingPaintTarget,
  color: string,
  text: string,
  anchor: FibTimeLabelAnchor,
): void {
  if (text === '') {
    return;
  }
  target.context.fillStyle = color;
  target.context.textAlign = anchor.textAlign;
  target.context.textBaseline = anchor.textBaseline;
  target.context.fillText(text, anchor.x, anchor.y);
}

/** The text a time level's label writes: its coefficient alone, and nothing while the Labels switch is off. */
export function fibTimeLabelText(value: number, labels: FibLabelSettings): string {
  return fibLevelLabel(value, '', { ...labels, showPrices: false });
}
