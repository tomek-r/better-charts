import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { drawFillPolygon } from '../geometry/canvasDraw';
import type { PanePoint, PaneSegment } from '../geometry/lineGeometry';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { paintFibLevelSegment } from '../fibonacci/fibLevelSegments';
import {
  anchorPlacementsOf,
  FIB_ANCHOR_KIND,
  fibAnchorHandlesOf,
  pointsRuleOf,
} from '../fibonacci/fibLevelToolFactory';
import { fibAnchorPointsOf, fibToolPluginOf } from '../fibonacci/fibToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { GANN_RAIL_GROUP, GannIconAnchors } from './gannFanPlugin';
import {
  gannSquareArcOutlineOf,
  gannSquareArcReachOf,
  gannSquareCornersFor,
  gannSquareFanLineOf,
  gannSquareLevelLinesOf,
  gannSquareRingOutlineOf,
  insideGannSquareRing,
  nearGannSquareSegments,
  segmentsOfPath,
  type GannSquareCorners,
  type GannSquareOrder,
} from './gannSquareGeometry';
import {
  GANN_SQUARE_STYLES,
  readGannSquareSettings,
  type GannSquareLevel,
  type GannSquareRatioLine,
  type GannSquareSettings,
  type GannSquareStroke,
} from './gannSquareStyles';

/**
 * The Gann square fixed: two anchors A and B, the square whose side is five times their pane distance and
 * runs from A towards B, and the figure it carries — the grid of its levels, the fan lines out of its start
 * corner and the arcs centred on it, each arc filled back to the arc before it.
 */

/** The id the square registers under, which is also the tool id its drawing declares. */
const PLUGIN_ID = 'gannSquareFixed';

/** How many anchors the square is placed from: the corner its figure starts at and the anchor measuring it. */
const POINT_COUNT = 2;

/** The input that measures the side from B towards A instead of from A towards B. */
const REVERSE_INPUT_ID = 'reverse';

/** The Reverse input: off starts the figure at A, on starts it at B. */
const GANN_SQUARE_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: REVERSE_INPUT_ID, title: 'Reverse', defaultValue: false },
];

/** The percent a fill of its whole colour draws at, which the arcs' rings take their share of. */
const FULL_OPACITY_PERCENT = 100;

/** One straight step of the figure with the colour and the stroke the row it comes from declares. */
export interface GannSquarePaintedSegment {
  readonly segment: PaneSegment;
  readonly color: string;
  readonly stroke: GannSquareStroke;
}

/** One ring the shown arcs fill behind them: the outline it covers and the colour of the arc closing it. */
export interface GannSquareRing {
  readonly outline: PanePoint[];
  readonly color: string;
}

/** Everything one paint or one hit test of a figure reads, measured on the pane the drawing sits on. */
export interface GannSquareFigure {
  readonly segments: readonly GannSquarePaintedSegment[];
  readonly rings: readonly GannSquareRing[];
}

/** A row that strokes the lines it draws in one colour and one stroke of its own. */
interface GannSquareStrokeRow {
  readonly color: string;
  readonly stroke: GannSquareStroke;
}

/** Paints one Gann square: the rings behind its arcs, then the steps of its grid, fan lines and arcs. */
function paintGannSquareTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readGannSquareSettings(context.settings);
  const figure = gannSquareFigureAt(context, settings);
  if (figure === null) {
    return;
  }
  paintGannSquareFigure(target, figure, settings.ringOpacityPercent);
}

/** Paints one figure: the rings behind its arcs, then the steps of its grid, fan lines and arcs. */
export function paintGannSquareFigure(
  target: ChartDrawingPaintTarget,
  figure: GannSquareFigure,
  ringOpacityPercent: number,
): void {
  paintGannSquareRings(target, figure.rings, ringOpacityPercent);
  for (const line of figure.segments) {
    paintFibLevelSegment(target, line.segment, line.color, line.stroke);
  }
}

/** Whether a pane point selects the square: on a line or an arc of its figure, or in a ring behind them. */
function hitGannSquareTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readGannSquareSettings(context.settings);
  const figure = gannSquareFigureAt(context, settings);
  return figure !== null && nearGannSquareFigure(x, y, figure);
}

/** Whether a pane point selects a figure: on a line or an arc of it, or in a ring behind them. */
export function nearGannSquareFigure(x: number, y: number, figure: GannSquareFigure): boolean {
  if (
    nearGannSquareSegments(
      x,
      y,
      figure.segments.map((line) => line.segment),
    )
  ) {
    return true;
  }
  return figure.rings.some((ring) => insideGannSquareRing(x, y, ring.outline));
}

/** The figure of one drawing, or null while the pane cannot place both of its anchors. */
function gannSquareFigureAt(context: GeometricDrawingContext, settings: GannSquareSettings): GannSquareFigure | null {
  const corners = gannSquareCornersAt(context);
  if (corners === null) {
    return null;
  }
  return gannSquareFigureOf(corners, settings);
}

/** The corners of one drawing: from A towards B, or from B towards A while its Reverse input is on. */
function gannSquareCornersAt(context: GeometricDrawingContext): GannSquareCorners | null {
  const anchors = fibAnchorPointsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return null;
  }
  return gannSquareCornersFor(anchors.pointA, anchors.pointB, orderOf(context.settings));
}

/** Which anchor the figure starts from, which Reverse swaps to B. */
function orderOf(settings: SettingValues): GannSquareOrder {
  return settings[REVERSE_INPUT_ID] === true ? 'fromB' : 'fromA';
}

/** The figure one square draws: the steps of its grid, fan lines and arcs, and the rings behind them. */
export function gannSquareFigureOf(corners: GannSquareCorners, settings: GannSquareSettings): GannSquareFigure {
  return {
    segments: [
      ...gridSegmentsOf(corners, settings.levels),
      ...fanSegmentsOf(corners, settings.fans),
      ...arcSegmentsOf(corners, settings.arcs),
    ],
    rings: ringsOf(corners, settings),
  };
}

/** The steps the shown levels stroke: a vertical down the box and a horizontal across it, each level. */
function gridSegmentsOf(corners: GannSquareCorners, levels: readonly GannSquareLevel[]): GannSquarePaintedSegment[] {
  return levels.flatMap((level) => paintedStepsOf(gannSquareLevelLinesOf(corners, level.share), level));
}

/** The steps the shown fan lines stroke: one straight line each, out of the start corner to the box edge. */
function fanSegmentsOf(corners: GannSquareCorners, fans: readonly GannSquareRatioLine[]): GannSquarePaintedSegment[] {
  return fans.map((fan) => ({
    segment: gannSquareFanLineOf(corners, fan.numerator, fan.denominator),
    color: fan.color,
    stroke: fan.stroke,
  }));
}

/** The steps the shown arcs stroke: the outline the box keeps of each one, in the colour of its own row. */
function arcSegmentsOf(corners: GannSquareCorners, arcs: readonly GannSquareRatioLine[]): GannSquarePaintedSegment[] {
  return arcs.flatMap((arc) => paintedStepsOf(segmentsOfPath(gannSquareArcOutlineOf(corners, reachOf(arc))), arc));
}

/** The given steps as the figure strokes them, each in the colour and the stroke of the row it comes from. */
function paintedStepsOf(steps: readonly PaneSegment[], row: GannSquareStrokeRow): GannSquarePaintedSegment[] {
  return steps.map((segment) => ({ segment, color: row.color, stroke: row.stroke }));
}

/**
 * The rings the shown arcs fill behind them, in the order the Style tab lists the arcs: each reaches back to
 * the arc before it, and the first one shown back to the start corner. A background drawn at zero opacity
 * fills no ring, so the figure has none.
 */
function ringsOf(corners: GannSquareCorners, settings: GannSquareSettings): GannSquareRing[] {
  if (settings.ringOpacityPercent <= 0) {
    return [];
  }
  const rings: GannSquareRing[] = [];
  let innerReach = 0;
  for (const arc of settings.arcs) {
    const outerReach = reachOf(arc);
    rings.push({ outline: gannSquareRingOutlineOf(corners, innerReach, outerReach), color: arc.color });
    innerReach = outerReach;
  }
  return rings;
}

/** How far the arc of one row reaches from the start corner, as a share of the box's own sides. */
function reachOf(arc: GannSquareRatioLine): number {
  return gannSquareArcReachOf(arc.numerator, arc.denominator);
}

/** Fills each ring in the colour of the arc that closes it, as strong as the background row asks for. */
function paintGannSquareRings(
  target: ChartDrawingPaintTarget,
  rings: readonly GannSquareRing[],
  opacityPercent: number,
): void {
  const ctx = target.context;
  ctx.save();
  ctx.globalAlpha = opacityPercent / FULL_OPACITY_PERCENT;
  for (const ring of rings) {
    drawFillPolygon(ctx, ring.outline, ring.color);
  }
  ctx.restore();
}

/** The rail glyph: the square A opens, with its grid, the fan lines out of A and the arcs centred on it. */
const GANN_SQUARE_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 21 L21 21 L21 4 L4 4 Z" />
      <path d="M12 4 L12 21" />
      <path d="M4 12 L21 12" />
      <path d="M4 21 L21 4" />
      <path d="M4 21 L21 13" />
      <path d="M10 21 A6 6 0 0 0 4 15" />
      <path d="M15 21 A11 11 0 0 0 4 10" />
      <GannIconAnchors start={{ x: 4, y: 21 }} end={{ x: 21, y: 4 }} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The rows and the anchors the square declares, which its plugin and its drawing tool share. */
const GANN_SQUARE_RULES: GeometricToolSpec['rules'] = {
  inputs: GANN_SQUARE_INPUTS,
  styles: GANN_SQUARE_STYLES,
  points: pointsRuleOf(POINT_COUNT),
};

/** The geometric drawing spec of the square: its rules, its paint, its hit test and one handle per anchor. */
const GANN_SQUARE_SPEC: GeometricToolSpec = {
  toolId: PLUGIN_ID,
  anchorKind: FIB_ANCHOR_KIND,
  pointCount: POINT_COUNT,
  rules: GANN_SQUARE_RULES,
  paint: paintGannSquareTool,
  hitTest: hitGannSquareTool,
  handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
};

/** The Gann square fixed tool: two anchors and the square whose side is five times their pane distance. */
export const gannSquareFixedPlugin: ChartToolPlugin<'gannSquareFixed'> = {
  ...fibToolPluginOf({
    id: PLUGIN_ID,
    label: 'Gann square fixed',
    icon: GANN_SQUARE_ICON,
    inputs: GANN_SQUARE_INPUTS,
    styles: GANN_SQUARE_STYLES,
    points: GANN_SQUARE_RULES.points,
    toolClass: pointDrawingToolOf(GANN_SQUARE_SPEC),
  }),
  railGroup: GANN_RAIL_GROUP,
};
