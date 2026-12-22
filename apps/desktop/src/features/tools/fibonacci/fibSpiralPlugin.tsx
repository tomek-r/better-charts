import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { applyLineStyle, drawStyledSegment } from '../geometry/canvasDraw';
import { nearSegment, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { anchorPlacementsOf, FIB_ANCHOR_KIND, fibAnchorHandlesOf, pointsRuleOf } from './fibLevelToolFactory';
import { FIB_TREND_LINE_ID } from './fibLevels';
import { fibSpiralPointsOf, fibSpiralRayOf, nearFibSpiral, type FibSpiralDirection } from './fibSpiralGeometry';
import { FibTrendGlyph, fibAnchorPointsOf, fibPaneSizeOf, fibToolPluginOf } from './fibToolPlugin';

/**
 * The Fib spiral tool: two anchors A and B, the ray that leaves A through B to the pane's edge and the spiral
 * that winds round A, its radius growing along the Fibonacci numbers from a fifth of the distance between the
 * anchors, so it is back on B a whole turn in. Both are stroked in the one line row its Style tab lists.
 */

/** The id the registry, the rail and every stored drawing know a spiral by. */
const TOOL_ID = 'fibSpiral';

/** How many anchors a spiral is placed from: A, and the B its ray runs through. */
const POINT_COUNT = 2;

/** The stored id of the switch that winds the spiral the other way round. */
const COUNTERCLOCKWISE_ID = 'counterclockwise';

/** The defaults of a spiral's line row, which strokes the ray and the spiral both: two px, solid, cyan. */
const SPIRAL_LINE_DEFAULTS: LineDrawStyle = { visible: true, color: '#00bcd4', width: 2, style: 'solid' };

/** The rail glyph: the trend line's anchors with a spiral winding out beside them. */
const FIB_SPIRAL_ICON: ChartToolIconSpec = {
  node: (
    <>
      <FibTrendGlyph />
      <path d="M13 11 A1.5 1.5 0 0 1 15 12 A3 3 0 0 1 13 16 A4 4 0 0 1 9 12" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Inputs of a spiral: the one switch that winds it the other way round, off unless it is turned on. */
const FIB_SPIRAL_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: COUNTERCLOCKWISE_ID, title: 'Counterclockwise', defaultValue: false },
];

/** The one line row a spiral lists, under the id its rail glyph and its painter both stroke. */
const SPIRAL_LINE_ROW: SettingStyleDefinition = lineStyleDef(FIB_TREND_LINE_ID, 'Line', SPIRAL_LINE_DEFAULTS);

/** The Style tab of a Fib spiral tool: the single line row its ray and its spiral are drawn in. */
export const FIB_SPIRAL_STYLES: readonly SettingStyleDefinition[] = [SPIRAL_LINE_ROW];

/** What a Fib spiral paints and hit-tests with, read from the drawing's stored settings. */
export interface FibSpiralSettings {
  readonly line: LineDrawStyle;
  readonly direction: FibSpiralDirection;
}

/** The stored settings of one spiral drawing: its line row, and the way its spiral turns round A. */
export function readFibSpiralSettings(settings: SettingValues): FibSpiralSettings {
  return { line: readLineStyle(settings, FIB_TREND_LINE_ID), direction: spiralDirectionOf(settings) };
}

/** The way a spiral turns, from the switch that holds it: clockwise unless the user turned it the other way. */
function spiralDirectionOf(settings: SettingValues): FibSpiralDirection {
  return settings[COUNTERCLOCKWISE_ID] === true ? 'counterclockwise' : 'clockwise';
}

/** Paints one drawing: its ray to the pane's edge, then the spiral that winds round anchor A. */
function paintFibSpiral(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readFibSpiralSettings(context.settings);
  if (!settings.line.visible) {
    return;
  }
  const anchors = fibAnchorPointsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return;
  }
  paintSpiralRay(target, fibSpiralRayOf(anchors, fibPaneSizeOf(context)), settings.line);
  paintSpiralPath(target, fibSpiralPointsOf(anchors, settings.direction), settings.line);
}

/** Whether a press selects one drawing: on its ray, or within the hit tolerance of a branch of its spiral. */
function hitFibSpiral(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readFibSpiralSettings(context.settings);
  if (!settings.line.visible) {
    return false;
  }
  const anchors = fibAnchorPointsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return false;
  }
  const ray = fibSpiralRayOf(anchors, fibPaneSizeOf(context));
  if (ray !== null && nearSegment(x, y, ray)) {
    return true;
  }
  return nearFibSpiral(x, y, anchors, settings.direction);
}

/** Strokes one drawing's ray, and nothing while the anchors give it no direction to reach along. */
function paintSpiralRay(target: ChartDrawingPaintTarget, ray: PaneSegment | null, line: LineDrawStyle): void {
  if (ray === null) {
    return;
  }
  drawStyledSegment(target.context, ray.x1, ray.y1, ray.x2, ray.y2, line);
}

/** Strokes one drawing's spiral: every sample of its path, joined in the stroke its line row declares. */
function paintSpiralPath(target: ChartDrawingPaintTarget, path: readonly PanePoint[], line: LineDrawStyle): void {
  if (path.length === 0) {
    return;
  }
  const ctx = target.context;
  ctx.save();
  applyLineStyle(ctx, line);
  ctx.beginPath();
  ctx.moveTo(path[0].x, path[0].y);
  for (const point of path.slice(1)) {
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** The geometric drawing spec of the tool: its rules, its paint, its hit test and one handle per anchor. */
const SPIRAL_TOOL: GeometricToolSpec = {
  toolId: TOOL_ID,
  pointCount: POINT_COUNT,
  anchorKind: FIB_ANCHOR_KIND,
  rules: { inputs: FIB_SPIRAL_INPUTS, styles: FIB_SPIRAL_STYLES, points: pointsRuleOf(POINT_COUNT) },
  paint: paintFibSpiral,
  hitTest: hitFibSpiral,
  handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
};

/** The Fib spiral tool: the ray A through B to the pane's edge and the spiral winding round A. */
export const fibSpiralPlugin: ChartToolPlugin<typeof TOOL_ID> = fibToolPluginOf<typeof TOOL_ID>({
  id: TOOL_ID,
  label: 'Fib spiral',
  icon: FIB_SPIRAL_ICON,
  inputs: FIB_SPIRAL_INPUTS,
  styles: FIB_SPIRAL_STYLES,
  points: pointsRuleOf(POINT_COUNT),
  toolClass: pointDrawingToolOf(SPIRAL_TOOL),
});
