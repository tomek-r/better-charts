import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { applyLineStyle } from '../geometry/canvasDraw';
import type { PanePoint, PaneSize } from '../geometry/lineGeometry';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { labelFontOf } from './fibLevelSegments';
import {
  anchorPlacementsOf,
  FIB_ANCHOR_KIND,
  fibAnchorHandlesOf,
  paintFibTrendSegments,
  pointsRuleOf,
  type FibAnchorPair,
} from './fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  FIB_LABEL_DEFAULTS,
  FIB_LEVEL_STROKE_DEFAULTS,
  fibBackgroundStyle,
  fibLevelLabel,
  fibLevelStyleRows,
  fibTrendLineStyle,
  type FibLabelSettings,
  type FibLevelRow,
  type FibLevelSettings,
  type FibLevelsFormat,
} from './fibLevels';
import {
  fibRingBandsOf,
  nearFibRings,
  type FibRingBand,
  type FibRingSide,
  type PaneFibEllipse,
  type PaneFibRingCurve,
  type PaneFibRingLevel,
} from './fibRingGeometry';
import {
  fibAnchorPointsOf,
  fibPaneSizeOf,
  fibStrokedLevelSettingsOf,
  fibStrokedLevelStyle,
  fibToolPluginOf,
  nearFibTrendLine,
  type FibAnchorPoints,
  type FibStrokedLevel,
  type FibStrokedLevelSettings,
} from './fibToolPlugin';

/**
 * The factory the two ring tools are built through. A tool declares only what it decides itself — its
 * identity, the switches its Inputs tab lists and the geometry that turns a level's coefficient into the
 * curve it draws and the point its label starts at — and gets the drawing that shares the level rows, the
 * trend line and the label rows of the other Fibonacci tools: the bands between neighbouring levels, the
 * curves, their labels, the hit test, the Style tab and one handle per anchor.
 */

/** How many anchors a ring tool is placed from: A and B. */
const POINT_COUNT = 2;

/** The two anchors the trend line joins: A to B. */
const TREND_SEGMENTS: readonly FibAnchorPair[] = [[0, 1]];

/** The thickness the trend line starts at, in pane CSS px. */
const TREND_LINE_WIDTH = 2;

/** The pane's left and top edges, in pane CSS px, which a band cut to one half starts its clip at. */
const PANE_LEFT_EDGE_X = 0;
const PANE_TOP_EDGE_Y = 0;

/** A whole turn in radians, which closes a curve, and the half turn its two drawn halves run through. */
const FULL_TURN_RADIANS = Math.PI * 2;
const HALF_TURN_RADIANS = Math.PI;

/** Where a ring's label sits on the point its curve reaches it at: starting there and centred on that row. */
const RING_LABEL_ALIGN: CanvasTextAlign = 'left';
const RING_LABEL_BASELINE: CanvasTextBaseline = 'middle';

/** The stored id of the switch that shows a ring's labels, and of the choice that picks their format. */
const LABELS_ID = 'labels';
const LEVELS_FORMAT_ID = 'levelsFormat';

/** The eleven coefficients both ring tools draw, each in the colour its own row paints and shown at first. */
const RING_LEVEL_ROWS: readonly FibLevelRow[] = [
  { value: 0.236, color: '#f23645', visible: true },
  { value: 0.382, color: '#ff9800', visible: true },
  { value: 0.5, color: '#089981', visible: true },
  { value: 0.618, color: '#4caf50', visible: true },
  { value: 0.786, color: '#00bcd4', visible: true },
  { value: 1, color: '#808080', visible: true },
  { value: 1.618, color: '#2962ff', visible: true },
  { value: 2.618, color: '#e91e63', visible: true },
  { value: 3.618, color: '#2962ff', visible: true },
  { value: 4.236, color: '#e91e63', visible: true },
  { value: 4.618, color: '#f23645', visible: true },
];

/** The switch that shows a ring's labels: on, each level writes its coefficient at its own label point. */
const RING_LABELS_SWITCH: SettingStyleDefinition = {
  kind: 'toggle',
  id: LABELS_ID,
  title: 'Labels',
  defaults: { visible: true },
};

/** The formats a ring's coefficient is written in, in the order the choice lists them. */
const RING_LEVELS_FORMATS: readonly { readonly value: FibLevelsFormat; readonly title: string }[] = [
  { value: 'values', title: 'Values' },
  { value: 'percents', title: 'Percents' },
];

/** The choice that picks whether a ring's label writes its coefficient as a fraction or as a percentage. */
const RING_LEVELS_FORMAT_CHOICE: SettingStyleDefinition = {
  kind: 'choice',
  id: LEVELS_FORMAT_ID,
  title: 'Levels format',
  defaultValue: FIB_LABEL_DEFAULTS.format,
  options: RING_LEVELS_FORMATS,
};

/** The label rows the ring tools and the wedge list: the switch that shows their labels and their format. */
export const RING_LABEL_STYLES: readonly SettingStyleDefinition[] = [RING_LABELS_SWITCH, RING_LEVELS_FORMAT_CHOICE];

/** The two anchors of one drawing on the pane, which is what every ring curve is measured from. */
export type FibRingAnchors = FibAnchorPoints;

/** How one ring tool turns a level's coefficient into its curve and says where that level's label starts. */
export interface FibRingShape {
  /** One level's curve, from the drawing's anchors, its coefficient and the switches the drawing stores. */
  readonly curveOf: (anchors: FibRingAnchors, coefficient: number, settings: SettingValues) => PaneFibRingCurve;
  /** The point one level's label starts at. */
  readonly labelPointOf: (curve: PaneFibRingCurve, anchors: FibRingAnchors) => PanePoint;
}

/** What one ring tool declares itself: its identity, its switches and the geometry only it decides. */
export interface FibRingToolSpec<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** The Inputs tab's rows, empty for a tool with no switch of its own. */
  readonly inputs: readonly SettingInputDefinition[];
  readonly shape: FibRingShape;
}

/** One shown ring level: the coefficient it sits at, its colour and the stroke its own row gives its curve. */
export type FibRingLevel = FibStrokedLevel;

/** What a ring tool paints and hit-tests with, read from the drawing's stored style values. */
export type FibRingSettings = FibStrokedLevelSettings;

/** Everything one ring tool is built from: its level styles, its Style tab and its plugin. */
export interface FibRingTool<T extends string = string> {
  readonly levelStyles: readonly SettingStyleLevel[];
  readonly styles: readonly SettingStyleDefinition[];
  readonly plugin: ChartToolPlugin<T>;
}

/** One shown level placed on the pane: the curve it draws, its colour and the stroke its row declares. */
interface PlacedRingLevel extends PaneFibRingLevel {
  readonly stroke: FibLevelSettings['stroke'];
}

/**
 * Builds one ring tool from its declaration: the level styles its Style tab lists, the Style tab itself and
 * the plugin that paints, hit-tests and edits a drawing.
 */
export function fibRingToolOf<T extends string>(spec: FibRingToolSpec<T>): FibRingTool<T> {
  const levelStyles = fibLevelStyleRows(fibRingLevelRows());
  const styles: readonly SettingStyleDefinition[] = [
    fibTrendLineStyle(TREND_LINE_WIDTH),
    ...levelStyles,
    fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
    ...RING_LABEL_STYLES,
  ];
  const plugin: ChartToolPlugin<T> = fibToolPluginOf<T>({
    id: spec.id,
    label: spec.label,
    icon: spec.icon,
    inputs: spec.inputs,
    styles,
    points: pointsRuleOf(POINT_COUNT),
    toolClass: pointDrawingToolOf(ringSpecOf(spec, levelStyles, styles)),
  });
  return { levelStyles, styles, plugin };
}

/**
 * The stored style values of one ring drawing as a paint and a hit test read them: its trend line, the
 * levels its rows show with the stroke each declares, the band's strength and its labels.
 */
export function readFibRingSettings(
  settings: SettingValues,
  levelStyles: readonly SettingStyleLevel[],
): FibRingSettings {
  return fibStrokedLevelSettingsOf(settings, levelStyles);
}

/** The level rows with the stroke each of them starts at: two px, solid. */
export function fibRingLevelRows(): readonly FibLevelRow[] {
  return RING_LEVEL_ROWS.map((row) => ({ ...row, ...FIB_LEVEL_STROKE_DEFAULTS }));
}

/** The geometric drawing spec of one declaration: its rules, its paint, its hit test and its handles. */
function ringSpecOf<T extends string>(
  spec: FibRingToolSpec<T>,
  levelStyles: readonly SettingStyleLevel[],
  styles: readonly SettingStyleDefinition[],
): GeometricToolSpec {
  return {
    toolId: spec.id,
    pointCount: POINT_COUNT,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: spec.inputs, styles, points: pointsRuleOf(POINT_COUNT) },
    paint: (target, context) => paintFibRingTool(target, context, spec, levelStyles),
    hitTest: (x, y, context) => hitFibRingTool(x, y, context, spec, levelStyles),
    handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
  };
}

/**
 * Paints one drawing: its trend line, then the bands its levels shade, the curve of every level and the
 * label each of those curves carries.
 */
function paintFibRingTool(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  spec: FibRingToolSpec,
  levelStyles: readonly SettingStyleLevel[],
): void {
  const settings = readFibRingSettings(context.settings, levelStyles);
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  paintFibTrendSegments(target, anchors, TREND_SEGMENTS, settings.trendLine);
  const ringAnchors = fibAnchorPointsOf(anchors);
  if (ringAnchors === null) {
    return;
  }
  const levels = placedRingLevelsOf(ringAnchors, settings.levels, context.settings, spec.shape);
  paintRingBands(target, levels, settings.bandOpacityPercent, fibPaneSizeOf(context));
  paintRingCurves(target, levels);
  paintRingLabels(target, levels, ringAnchors, settings.labels, spec.shape);
}

/** Whether a pane point selects the drawing: on its trend line, on a level's curve or inside a shaded band. */
function hitFibRingTool(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  spec: FibRingToolSpec,
  levelStyles: readonly SettingStyleLevel[],
): boolean {
  const settings = readFibRingSettings(context.settings, levelStyles);
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  if (nearFibTrendLine(x, y, anchors, TREND_SEGMENTS, settings.trendLine)) {
    return true;
  }
  const ringAnchors = fibAnchorPointsOf(anchors);
  if (ringAnchors === null) {
    return false;
  }
  const levels = placedRingLevelsOf(ringAnchors, settings.levels, context.settings, spec.shape);
  return nearFibRings(x, y, levels, settings.bandOpacityPercent);
}

/** Every shown level placed on the pane by the curve the tool draws for it. */
function placedRingLevelsOf(
  anchors: FibRingAnchors,
  levels: readonly FibRingLevel[],
  settings: SettingValues,
  shape: FibRingShape,
): PlacedRingLevel[] {
  return levels.map((level) => ({
    value: level.value,
    color: level.color,
    stroke: level.stroke,
    curve: shape.curveOf(anchors, level.value, settings),
  }));
}

/** Fills the band each shown level shades, in that level's translucent colour. */
function paintRingBands(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibRingLevel[],
  bandOpacityPercent: number,
  pane: PaneSize,
): void {
  for (const band of fibRingBandsOf(levels, bandOpacityPercent)) {
    paintRingBand(target, band, pane);
  }
}

/** Fills one band, cut to the half it draws, and nothing while the band encloses no area at all. */
function paintRingBand(target: ChartDrawingPaintTarget, band: FibRingBand, pane: PaneSize): void {
  if (band.outer.radiusX === 0 || band.outer.radiusY === 0) {
    return;
  }
  const ctx = target.context;
  ctx.save();
  if (band.half !== null) {
    clipToDrawnSide(ctx, band, pane);
  }
  ctx.beginPath();
  addEllipsePath(ctx, band.outer);
  if (band.inner !== null) {
    addEllipsePath(ctx, band.inner);
  }
  ctx.fillStyle = band.color;
  ctx.fill(band.inner === null ? 'nonzero' : 'evenodd');
  ctx.restore();
}

/** Cuts the context to the pane rows on the side of the band's centre row that the band was drawn on. */
function clipToDrawnSide(ctx: CanvasRenderingContext2D, band: FibRingBand, pane: PaneSize): void {
  const centerY = band.outer.center.y;
  const fromY = band.half === 'upper' ? PANE_TOP_EDGE_Y : centerY;
  const toY = band.half === 'upper' ? centerY : pane.height;
  ctx.beginPath();
  ctx.rect(PANE_LEFT_EDGE_X, fromY, pane.width, toY - fromY);
  ctx.clip();
}

/** Adds one closed ellipse to the current path. */
function addEllipsePath(ctx: CanvasRenderingContext2D, ellipse: PaneFibEllipse): void {
  const { center } = ellipse;
  ctx.moveTo(center.x + ellipse.radiusX, center.y);
  ctx.ellipse(center.x, center.y, ellipse.radiusX, ellipse.radiusY, 0, 0, FULL_TURN_RADIANS);
  ctx.closePath();
}

/** Strokes every shown level's curve in its own colour and the stroke its row declares. */
function paintRingCurves(target: ChartDrawingPaintTarget, levels: readonly PlacedRingLevel[]): void {
  for (const level of levels) {
    paintRingCurve(target, level);
  }
}

/** Strokes one level's curve, and nothing while the curve has no extent to stroke. */
function paintRingCurve(target: ChartDrawingPaintTarget, level: PlacedRingLevel): void {
  if (level.curve.radiusX === 0 && level.curve.radiusY === 0) {
    return;
  }
  const ctx = target.context;
  ctx.save();
  applyLineStyle(ctx, fibStrokedLevelStyle(level));
  ctx.beginPath();
  addCurvePath(ctx, level.curve);
  ctx.stroke();
  ctx.restore();
}

/** Adds a level's curve to the current path: its whole ellipse, or the half its tool draws. */
function addCurvePath(ctx: CanvasRenderingContext2D, curve: PaneFibRingCurve): void {
  const turn = curveTurnOf(curve.half);
  ctx.ellipse(curve.center.x, curve.center.y, curve.radiusX, curve.radiusY, 0, turn.from, turn.to);
}

/** The angles a curve runs through, in radians: a whole turn, or the half above or below its centre's row. */
function curveTurnOf(half: FibRingSide | null): { readonly from: number; readonly to: number } {
  if (half === null) {
    return { from: 0, to: FULL_TURN_RADIANS };
  }
  return half === 'upper' ? { from: HALF_TURN_RADIANS, to: FULL_TURN_RADIANS } : { from: 0, to: HALF_TURN_RADIANS };
}

/** Writes each level's coefficient at the point its curve's label starts, in that level's colour. */
function paintRingLabels(
  target: ChartDrawingPaintTarget,
  levels: readonly PlacedRingLevel[],
  anchors: FibRingAnchors,
  labels: FibLabelSettings,
  shape: FibRingShape,
): void {
  const placements = levels.map((level) => ringLabelPlacementOf(level, anchors, labels, shape));
  paintFibLevelLabels(target.context, placements, labels);
}

/** One level's label as a ring tool writes it: its coefficient, in its colour, at its curve's label point. */
function ringLabelPlacementOf(
  level: PlacedRingLevel,
  anchors: FibRingAnchors,
  labels: FibLabelSettings,
  shape: FibRingShape,
): FibLabelPlacement {
  return {
    text: fibRingLabelText(level.value, labels),
    color: level.color,
    point: shape.labelPointOf(level.curve, anchors),
  };
}

/** One level's label ready to write: the text it writes, the colour it writes in and the point it starts at. */
export interface FibLabelPlacement {
  readonly text: string;
  readonly color: string;
  readonly point: PanePoint;
}

/**
 * Writes each level's label at the point it starts at, in the level's own colour, on the middle of its row,
 * and nothing for a level whose label settings write no text.
 */
export function paintFibLevelLabels(
  ctx: CanvasRenderingContext2D,
  placements: readonly FibLabelPlacement[],
  labels: FibLabelSettings,
): void {
  ctx.save();
  ctx.font = labelFontOf(labels.fontSize);
  ctx.textAlign = RING_LABEL_ALIGN;
  ctx.textBaseline = RING_LABEL_BASELINE;
  for (const placement of placements) {
    paintFibLevelLabel(ctx, placement);
  }
  ctx.restore();
}

/** Writes one level's label, and nothing while its label settings write no text. */
function paintFibLevelLabel(ctx: CanvasRenderingContext2D, placement: FibLabelPlacement): void {
  if (placement.text === '') {
    return;
  }
  ctx.fillStyle = placement.color;
  ctx.fillText(placement.text, placement.point.x, placement.point.y);
}

/** The text a ring level's label writes: its coefficient alone, and nothing while the Labels switch is off. */
export function fibRingLabelText(coefficient: number, labels: FibLabelSettings): string {
  return fibLevelLabel(coefficient, '', { ...labels, showPrices: false });
}
