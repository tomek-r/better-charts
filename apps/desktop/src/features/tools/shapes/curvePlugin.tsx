import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { anchorFromPointer, screenPointOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { applyLineStyle, drawFillPolygon, drawLineEndArrow } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import { extendInputs, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { paintTwoAnchorPreview, type GeometricDrawingContext } from '../geometry/pointDrawingTool';
import {
  EXTEND_LEFT_INPUT_ID,
  EXTEND_RIGHT_INPUT_ID,
  LEFT_END_INPUT,
  LEFT_END_INPUT_ID,
  LINE_ICON_FRAME,
  RIGHT_END_INPUT,
  RIGHT_END_INPUT_ID,
  readLineEnd,
  readSwitch,
} from '../lines/lineSettings';
import {
  curveAddedPoints,
  curveEndNeighbours,
  curveHit,
  curveOf,
  curvePoints,
  doubleCurveAddedPoints,
  doubleCurveOf,
  leftEndOf,
  strokedCurvePoints,
  type Curve,
  type CurveReach,
} from './curveGeometry';
import {
  anchorHandles,
  createShapePlugin,
  selectsShape,
  shapeAnchorPoints,
  type ShapePluginIdentity,
} from './polygonShapePlugin';
import { readShapeBackground, readShapeBorder } from './shapeSettings';

/**
 * The curve and the double curve. Both are placed by two presses, the last one adding the points the curve bends
 * through; both fill the area between the curve and the chord its presses named, and each Extend switch carries the
 * end on the side of the pane it names on past that end. They differ only in the shape their anchors name, so the
 * paint, the hit test and the handles are this one module.
 */

/** The colour the curve starts in, which its background is a shade of. */
const CURVE_COLOR = '#2962ff';

/** The colour the double curve starts in, which its background is a shade of. */
const DOUBLE_CURVE_COLOR = '#311b92';

/** How many presses place either curve: the two ends of its chord. */
const CURVE_PRESS_COUNT = 2;

/** How many anchors one curve stores: its two presses and the one point the last press adds. */
const CURVE_ANCHOR_COUNT = 3;

/** How many anchors one double curve stores: its two presses and the two points the last press adds. */
const DOUBLE_CURVE_ANCHOR_COUNT = 4;

/** The Inputs every curve offers: its two Extend switches, then how each of its own ends is drawn. */
const CURVE_INPUTS: readonly SettingInputDefinition[] = [...extendInputs(), LEFT_END_INPUT, RIGHT_END_INPUT];

/** The circle each of a curve icon's two ends wears, so the icon names the ends its anchors name. */
const CURVE_ICON_ENDS = (
  <>
    <circle cx="4" cy="19" r="1.8" />
    <circle cx="22" cy="7" r="1.8" />
  </>
);

/** What both curve tools declare, whatever shape their anchors name. */
const CURVE_TOOL_IDENTITY = {
  pointCount: CURVE_PRESS_COUNT,
  background: 'hidden',
  inputs: CURVE_INPUTS,
} as const;

/** What one of the two curves stores and draws: how many anchors it holds and the curve they name. */
interface CurveShape {
  /** How many anchors one drawing stores: its presses and the points they add between them. */
  readonly anchorCount: number;
  /** The points the tool adds to its two presses when the last one is released. */
  readonly addedPointsOf: (from: PanePoint, to: PanePoint) => readonly PanePoint[];
  /** The curve its stored anchors name, in pane CSS px. */
  readonly curveOf: (points: readonly PanePoint[]) => Curve;
}

/** The curve's shape: its third anchor is the point it passes through. */
const CURVE_SHAPE: CurveShape = {
  anchorCount: CURVE_ANCHOR_COUNT,
  addedPointsOf: curveAddedPoints,
  curveOf: ([from, to, through]) => curveOf(from, to, through),
};

/** The double curve's shape: its third and fourth anchors are the two points it bends through. */
const DOUBLE_CURVE_SHAPE: CurveShape = {
  anchorCount: DOUBLE_CURVE_ANCHOR_COUNT,
  addedPointsOf: doubleCurveAddedPoints,
  curveOf: ([from, to, firstBend, secondBend]) => doubleCurveOf(from, to, firstBend, secondBend),
};

/** The chart a curve's last press reads the pane and its anchors through. */
type CurveHost = GeometricDrawingContext['host'];

export const curvePlugin: ChartToolPlugin<'curve'> = createCurvePlugin(
  {
    ...CURVE_TOOL_IDENTITY,
    id: 'curve',
    label: 'Curve',
    color: CURVE_COLOR,
    icon: {
      node: (
        <>
          <path d="M4 19Q5 7 22 7" />
          {CURVE_ICON_ENDS}
        </>
      ),
      ...LINE_ICON_FRAME,
    },
  },
  CURVE_SHAPE,
);

export const doubleCurvePlugin: ChartToolPlugin<'doubleCurve'> = createCurvePlugin(
  {
    ...CURVE_TOOL_IDENTITY,
    id: 'doubleCurve',
    label: 'Double curve',
    color: DOUBLE_CURVE_COLOR,
    icon: {
      node: (
        <>
          <path d="M4 19C9 6 17 20 22 7" />
          {CURVE_ICON_ENDS}
        </>
      ),
      ...LINE_ICON_FRAME,
    },
  },
  DOUBLE_CURVE_SHAPE,
);

/** One curve tool: the shared shape assembly around the curve its anchors name, its points and its presses. */
function createCurvePlugin<Id extends string>(
  identity: Omit<ShapePluginIdentity<Id>, 'anchorCount'>,
  shape: CurveShape,
): ChartToolPlugin<Id> {
  return createShapePlugin(
    { ...identity, anchorCount: shape.anchorCount },
    {
      paint: (target, context) => paintCurve(target, context, shape),
      hitTest: (x, y, context) => hitsCurve(x, y, context, shape),
      handlesFor: anchorHandles,
      completeAnchors: (host, anchors) => curveAnchorsWith(host, anchors, shape.addedPointsOf),
    },
  );
}

/** The anchors a curve holds once its last press is released: the pressed ones and the ones its shape adds. */
function curveAnchorsWith(
  host: CurveHost,
  anchors: readonly GeometricAnchor[],
  addedPointsOf: CurveShape['addedPointsOf'],
): GeometricAnchor[] | null {
  if (anchors.length !== CURVE_PRESS_COUNT) {
    return null;
  }
  const from = screenPointOf(host.geometry, anchors[0], 'timePrice');
  const to = screenPointOf(host.geometry, anchors[1], 'timePrice');
  if (from === null || to === null) {
    return null;
  }
  const added: GeometricAnchor[] = [];
  for (const point of addedPointsOf(from, to)) {
    const anchor = anchorFromPointer(host, point.x, point.y, 'timePrice');
    if (anchor === null) {
      return null;
    }
    added.push(anchor);
  }
  return [...anchors, ...added];
}

/** The curve one drawing's anchors name in pane CSS px, or null while they name none yet. */
function curveOfDrawing(context: GeometricDrawingContext, shape: CurveShape): Curve | null {
  const points = shapeAnchorPoints(context);
  if (points.length !== shape.anchorCount) {
    return null;
  }
  return shape.curveOf(points);
}

/** The half-placed curve previews its chord, and a placed one is filled, stroked and ended as its settings ask. */
function paintCurve(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, shape: CurveShape): void {
  const curve = curveOfDrawing(context, shape);
  if (curve === null) {
    paintTwoAnchorPreview(target, context, readShapeBorder(context.settings));
    return;
  }
  paintPlacedCurve(target, context, curve);
}

/** One placed curve: its background between curve and chord, then its stroke and the arrowheads of its ends. */
function paintPlacedCurve(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, curve: Curve): void {
  const background = readShapeBackground(context.settings);
  if (background.visible) {
    drawFillPolygon(target.context, curvePoints(curve), background.color);
  }
  const border = readShapeBorder(context.settings);
  if (!border.visible) {
    return;
  }
  strokeCurve(target, context, curve, border);
  paintCurveEnds(target.context, curve, border, context.settings);
}

/** The curve stroked in its border style, with whatever its Extend switches carry past its own ends. */
function strokeCurve(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  curve: Curve,
  border: LineDrawStyle,
): void {
  const ctx = target.context;
  const reach = curveReach(context.settings, target.viewport.chartRect);
  ctx.save();
  applyLineStyle(ctx, border);
  ctx.beginPath();
  tracePoints(ctx, strokedCurvePoints(curve, reach));
  ctx.stroke();
  ctx.restore();
}

/** How far the curve's stroke reaches past its ends: the pane it may leave, and its two Extend switches. */
function curveReach(settings: SettingValues, pane: CurveReach['pane']): CurveReach {
  return {
    pane,
    extendLeft: readSwitch(settings, EXTEND_LEFT_INPUT_ID),
    extendRight: readSwitch(settings, EXTEND_RIGHT_INPUT_ID),
  };
}

/**
 * The arrowheads the curve's ends wear: the Left end and Right end choices name the end with the smaller and the
 * larger x, and each arrowhead points away along the curve's own direction at that end.
 */
function paintCurveEnds(
  ctx: CanvasRenderingContext2D,
  curve: Curve,
  border: LineDrawStyle,
  settings: SettingValues,
): void {
  const { afterStart, beforeEnd } = curveEndNeighbours(curve);
  const startIsLeft = leftEndOf(curve) === 'first';
  const startChoice = startIsLeft ? LEFT_END_INPUT_ID : RIGHT_END_INPUT_ID;
  const endChoice = startIsLeft ? RIGHT_END_INPUT_ID : LEFT_END_INPUT_ID;
  if (readLineEnd(settings, startChoice) === 'arrow') {
    drawLineEndArrow(ctx, curve.from, afterStart, border);
  }
  if (readLineEnd(settings, endChoice) === 'arrow') {
    drawLineEndArrow(ctx, curve.to, beforeEnd, border);
  }
}

/**
 * Whether a pane press selects a curve: its stroke where its Extend switches carry it, and the area it closes
 * while its background is shown.
 */
function hitsCurve(x: number, y: number, context: GeometricDrawingContext, shape: CurveShape): boolean {
  const curve = curveOfDrawing(context, shape);
  if (curve === null) {
    return false;
  }
  const reach = curveReach(context.settings, context.host.geometry.viewport().chartRect);
  return selectsShape(curveHit(x, y, curve, reach), context.settings);
}

/** Points on the context's path: the first one starts it and every one after it is joined to the last. */
function tracePoints(ctx: CanvasRenderingContext2D, points: readonly PanePoint[]): void {
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (index === 0) {
      ctx.moveTo(point.x, point.y);
      continue;
    }
    ctx.lineTo(point.x, point.y);
  }
}
