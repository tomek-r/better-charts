import type { LineDashKind } from '../../../shared/canvas/dashPatterns';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { arcWedgePath, type PaneArcWedge } from '../geometry/arcWedge';
import { applyLineStyle } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  anchorPlacementsOf,
  completeAnchorsOf,
  FIB_ANCHOR_KIND,
  paintFibTrendSegments,
  pointsRuleOf,
  type FibAnchor,
  type FibAnchorPair,
} from './fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  fibBackgroundStyle,
  fibLevelStyleRows,
  fibTrendLineStyle,
  type FibLabelSettings,
  type FibLevelRow,
  type FibLevelSettings,
} from './fibLevels';
import { RING_LABEL_STYLES, fibRingLabelText, fibRingLevelRows, paintFibLevelLabels } from './fibRingToolFactory';
import {
  fibStrokedLevelSettingsOf,
  fibStrokedLevelStyle,
  fibToolPluginOf,
  nearFibTrendLine,
  type FibStrokedLevel,
  type FibStrokedLevelSettings,
} from './fibToolPlugin';
import {
  fibWedgeArcOf,
  fibWedgeLabelPoint,
  fibWedgeSecondEnd,
  fibWedgeSlicesOf,
  nearFibWedge,
  type FibWedgeAnchors,
  type FibWedgeSlice,
  type PaneFibWedgeLevel,
} from './fibWedgeGeometry';

/**
 * The Fib wedge tool: three anchors A, B and C, with the arc every shown level draws round A between the
 * edge A-B and the edge A-C, and the slices the levels shade between those arcs. C only aims the second
 * edge, which runs from A towards C for the length of A-B, so the handle of C sits on that edge's end.
 */

/** How many anchors a wedge is placed from: A, B and the direction C. */
const POINT_COUNT = 3;

/** The anchor that aims the second edge, and whose handle sits on the far end of that edge. */
const ANCHOR_C_INDEX = 2;

/** The handle id of each anchor, in placement order. */
const WEDGE_HANDLE_IDS = ['anchorA', 'anchorB', 'anchorC'] as const;

/** The two stretches the trend line covers: A to B, and A to the far end of the second edge. */
const TREND_SEGMENTS: readonly FibAnchorPair[] = [
  [0, 1],
  [0, 2],
];

/** The thickness the trend line starts at, in pane CSS px. */
const TREND_LINE_WIDTH = 2;

/** The dash pattern the trend line starts in: solid, unlike the level tools' dashed one. */
const TREND_LINE_DASH: LineDashKind = 'solid';

/** How many of the eleven level rows a wedge shows at first: the six from 0.236 up to 1. */
const SHOWN_LEVEL_COUNT = 6;

/** A wedge has no Inputs of its own: no Extend, Reverse or log switch. */
const FIB_WEDGE_INPUTS: readonly SettingInputDefinition[] = [];

/** The rail glyph: the two edges of a wedge out of A and the arcs its levels draw between them. */
const FIB_WEDGE_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 20 L20 20" />
      <path d="M4 20 L4 4" />
      <path d="M20 20 A16 16 0 0 0 4 4" />
      <path d="M12 20 A8 8 0 0 0 4 12" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** One shown level of a wedge placed on the pane, with the stroke its own row declares. */
interface PlacedWedgeLevel extends PaneFibWedgeLevel {
  readonly stroke: FibLevelSettings['stroke'];
}

/** The level rows a wedge lists: the ring tools' eleven rows, only the six up to 1 shown at first. */
function wedgeLevelRows(): readonly FibLevelRow[] {
  return fibRingLevelRows().map((row, index) => ({ ...row, visible: index < SHOWN_LEVEL_COUNT }));
}

/** The level rows of a Fib wedge, in the order its Style tab lists them. */
export const FIB_WEDGE_LEVEL_STYLES: readonly SettingStyleLevel[] = fibLevelStyleRows(wedgeLevelRows());

/** The Style tab of a Fib wedge: its trend line, its level rows, its background and its labels. */
export const FIB_WEDGE_STYLES: readonly SettingStyleDefinition[] = [
  fibTrendLineStyle(TREND_LINE_WIDTH, TREND_LINE_DASH),
  ...FIB_WEDGE_LEVEL_STYLES,
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
  ...RING_LABEL_STYLES,
];

/** The stored style values of one wedge drawing as a paint and a hit test read them. */
export function readFibWedgeSettings(settings: SettingValues): FibStrokedLevelSettings {
  return fibStrokedLevelSettingsOf(settings, FIB_WEDGE_LEVEL_STYLES);
}

/** The Fib wedge tool: arcs round A between the edges A-B and A-C, and the slices between those arcs. */
export const fibWedgePlugin: ChartToolPlugin<'fibWedge'> = fibToolPluginOf<'fibWedge'>({
  id: 'fibWedge',
  label: 'Fib wedge',
  icon: FIB_WEDGE_ICON,
  inputs: FIB_WEDGE_INPUTS,
  styles: FIB_WEDGE_STYLES,
  points: pointsRuleOf(POINT_COUNT),
  toolClass: pointDrawingToolOf(wedgeSpecOf()),
});

/** The geometric drawing spec of a Fib wedge: its rules, its paint, its hit test and its handles. */
function wedgeSpecOf(): GeometricToolSpec {
  return {
    toolId: 'fibWedge',
    pointCount: POINT_COUNT,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: FIB_WEDGE_INPUTS, styles: FIB_WEDGE_STYLES, points: pointsRuleOf(POINT_COUNT) },
    paint: paintFibWedgeTool,
    hitTest: hitFibWedgeTool,
    handlesFor: wedgeHandlesOf,
  };
}

/** Paints one wedge: its trend line, then the slices its levels shade, their arcs and their labels. */
function paintFibWedgeTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readFibWedgeSettings(context.settings);
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  paintFibTrendSegments(target, trendAnchorsOf(anchors), TREND_SEGMENTS, settings.trendLine);
  const wedgeAnchors = wedgeAnchorsOf(anchors);
  if (wedgeAnchors === null) {
    return;
  }
  const levels = placedWedgeLevelsOf(wedgeAnchors, settings.levels);
  paintWedgeSlices(target, levels, settings.bandOpacityPercent);
  paintWedgeArcs(target, levels);
  paintWedgeLabels(target, levels, settings.labels);
}

/** Whether a pane point selects the drawing: on its trend line, on a level's arc or inside a shaded slice. */
function hitFibWedgeTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readFibWedgeSettings(context.settings);
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  if (nearFibTrendLine(x, y, trendAnchorsOf(anchors), TREND_SEGMENTS, settings.trendLine)) {
    return true;
  }
  const wedgeAnchors = wedgeAnchorsOf(anchors);
  if (wedgeAnchors === null) {
    return false;
  }
  return nearFibWedge(x, y, placedWedgeLevelsOf(wedgeAnchors, settings.levels), settings.bandOpacityPercent);
}

/** The three anchors of one wedge on the pane, or null while any of them is still missing or off the pane. */
function wedgeAnchorsOf(anchors: readonly (FibAnchor | null)[]): FibWedgeAnchors | null {
  const placed = completeAnchorsOf(anchors);
  if (placed === null) {
    return null;
  }
  const [anchorA, anchorB, anchorC] = placed;
  return { pointA: anchorA.point, pointB: anchorB.point, pointC: anchorC.point };
}

/** The anchors the wedge's trend line runs between: A and B as placed, C on the far end of the second edge. */
function trendAnchorsOf(anchors: readonly (FibAnchor | null)[]): Array<FibAnchor | null> {
  const placed = wedgeAnchorsOf(anchors);
  return anchors.map((anchor, index) => trendAnchorOf(anchor, index, placed));
}

/** One anchor of that trend line: C draws nothing until it stands on the far end of the second edge. */
function trendAnchorOf(anchor: FibAnchor | null, index: number, placed: FibWedgeAnchors | null): FibAnchor | null {
  if (index !== ANCHOR_C_INDEX) {
    return anchor;
  }
  if (anchor === null || placed === null) {
    return null;
  }
  return { ...anchor, point: fibWedgeSecondEnd(placed) };
}

/**
 * One handle per placed anchor: A and B on their own points and C on the far end of the second edge, which
 * is as far from A as B is.
 */
function wedgeHandlesOf(context: GeometricDrawingContext): GeometricHandle[] {
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  const placed = wedgeAnchorsOf(anchors);
  return anchors.flatMap((anchor, index) => {
    const point = wedgeHandlePointOf(anchor, index, placed);
    return point === null ? [] : [anchorDragHandle(WEDGE_HANDLE_IDS[index], index, point)];
  });
}

/** Where one anchor's handle sits: A and B on their own points, C on the far end of the second edge. */
function wedgeHandlePointOf(anchor: FibAnchor | null, index: number, placed: FibWedgeAnchors | null): PanePoint | null {
  if (anchor === null) {
    return null;
  }
  if (index !== ANCHOR_C_INDEX) {
    return anchor.point;
  }
  return placed === null ? null : fibWedgeSecondEnd(placed);
}

/** Every shown level placed on the pane at the arc its coefficient draws. */
function placedWedgeLevelsOf(anchors: FibWedgeAnchors, levels: readonly FibStrokedLevel[]): PlacedWedgeLevel[] {
  const placed: PlacedWedgeLevel[] = [];
  for (const level of levels) {
    const arc = fibWedgeArcOf(anchors, level.value);
    if (arc === null) {
      continue;
    }
    placed.push({ value: level.value, color: level.color, stroke: level.stroke, arc });
  }
  return placed;
}

/** Fills the slice each shown level shades, in that level's translucent colour. */
function paintWedgeSlices(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibWedgeLevel[],
  bandOpacityPercent: number,
): void {
  for (const slice of fibWedgeSlicesOf(levels, bandOpacityPercent)) {
    paintWedgeSlice(target, slice);
  }
}

/** Fills one slice of the wedge, in its own translucent colour, along the outline its two radii span. */
function paintWedgeSlice(target: ChartDrawingPaintTarget, slice: FibWedgeSlice): void {
  const outline = arcWedgePath(slice.wedge);
  const ctx = target.context;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(outline[0].x, outline[0].y);
  for (const point of outline.slice(1)) {
    ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.fillStyle = slice.color;
  ctx.fill();
  ctx.restore();
}

/** Strokes every shown level's arc in its own colour and the stroke its row declares. */
function paintWedgeArcs(target: ChartDrawingPaintTarget, levels: readonly PlacedWedgeLevel[]): void {
  for (const level of levels) {
    paintWedgeArc(target, level);
  }
}

/** Strokes one level's arc, in the level's colour and the stroke its row declares. */
function paintWedgeArc(target: ChartDrawingPaintTarget, level: PlacedWedgeLevel): void {
  const ctx = target.context;
  ctx.save();
  applyLineStyle(ctx, fibStrokedLevelStyle(level));
  ctx.beginPath();
  addArcPath(ctx, level.arc);
  ctx.stroke();
  ctx.restore();
}

/** Adds one level's arc to the current path: round A, from the edge A-B over to the edge A-C. */
function addArcPath(ctx: CanvasRenderingContext2D, arc: PaneArcWedge): void {
  const endAngle = arc.startAngle + arc.sweepAngle;
  ctx.arc(arc.centre.x, arc.centre.y, arc.outerRadius, arc.startAngle, endAngle, arc.sweepAngle < 0);
}

/** Writes each level's coefficient at the point its arc's bisector puts it, in that level's colour. */
function paintWedgeLabels(
  target: ChartDrawingPaintTarget,
  levels: readonly PlacedWedgeLevel[],
  labels: FibLabelSettings,
): void {
  const placements = levels.map((level) => ({
    text: fibRingLabelText(level.value, labels),
    color: level.color,
    point: fibWedgeLabelPoint(level.arc),
  }));
  paintFibLevelLabels(target.context, placements, labels);
}
