import type { ChartDrawingPointRule, ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { applyLineStyle } from '../geometry/canvasDraw';
import { nearSegment, pointInPolygon, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';
import type { LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
  type PlacementPress,
  type PlacementStep,
} from '../geometry/pointDrawingTool';
import { anchorHandles, SHAPE_RAIL_GROUP, shapeAnchorPoints, type ShapeHitRegion } from './polygonShapePlugin';

/**
 * The path and the polyline. Both take a press for every point until the user finishes the drawing: a press
 * within the ending distance of the last point placed ends it, and the polyline's press within that distance
 * of its first point closes its outline by storing that first point again as the last one. Both hold up to the
 * bound of points a record holds, preview the segments they have placed and one to the pointer with no
 * arrowhead yet, and paint the outline their own settings ask for, so the two tools differ only in what their
 * settings offer and in what they do with the two ends of the outline.
 */

/** How close a press must land to an end of a placement to end it, in pane CSS px. */
const ENDING_DISTANCE_PX = 10;

/** The most points one record holds: the press that adds the last of them finishes the drawing. */
export const MAX_DRAWING_POINTS = 2000;

/** The fewest points a drawing holds: two of them name a line. */
export const MIN_DRAWING_POINTS = 2;

/** The fewest points a closed outline holds: three of them enclose an area. */
const MIN_CLOSED_POINTS = 3;

/** The anchors one path or polyline holds: the two a line needs at the fewest, the record's bound at the most. */
export function multiPointPoints(): ChartDrawingPointRule {
  return { min: MIN_DRAWING_POINTS, max: MAX_DRAWING_POINTS, anchor: 'timePrice', timeCoordinate: 'bar' };
}

/** Whether a press within the ending distance of the placement's first point closes the outline it names. */
type FirstPointPress = 'closesOutline' | 'addsPoint';

/**
 * The presses of a path: every press adds its point, a press within the ending distance of the last point placed
 * ends the drawing as it stands, and the press that would take the record past its bound ends it too.
 */
export const pathPlacementPress: NonNullable<GeometricToolSpec['placementPress']> = (host, press) =>
  placementStepOf(host, press, 'addsPoint');

/**
 * The presses of a polyline: those of a path, and a press within the ending distance of the first point placed
 * closes the outline once three points stand in it.
 */
export const polylinePlacementPress: NonNullable<GeometricToolSpec['placementPress']> = (host, press) =>
  placementStepOf(host, press, 'closesOutline');

/** What one press does to a placement: the distance to the last point is judged before the distance to the first. */
function placementStepOf(host: ChartToolHost, press: PlacementPress, firstPointPress: FirstPointPress): PlacementStep {
  const { anchor, anchors } = press;
  if (anchors.length > 0 && withinEndingDistance(host, anchor, anchors[anchors.length - 1])) {
    return endsPlacement(anchors);
  }
  if (firstPointPress === 'closesOutline' && closesOutlineAt(host, anchor, anchors)) {
    return { kind: 'finished', anchors: [...anchors, anchors[0]] };
  }
  return addsPoint(anchors, anchor);
}

/** Whether a press stands within the ending distance of the first point of a placement three points long. */
function closesOutlineAt(host: ChartToolHost, anchor: GeometricAnchor, anchors: readonly GeometricAnchor[]): boolean {
  if (anchors.length < MIN_CLOSED_POINTS) {
    return false;
  }
  return withinEndingDistance(host, anchor, anchors[0]);
}

/** A press near the end of a placement ends it; with fewer than two points placed it changes nothing at all. */
function endsPlacement(anchors: readonly GeometricAnchor[]): PlacementStep {
  return anchors.length < MIN_DRAWING_POINTS ? { kind: 'ignored' } : { kind: 'finished', anchors };
}

/** A press far from both ends adds its point, finishing the drawing once the record holds its last point. */
function addsPoint(anchors: readonly GeometricAnchor[], anchor: GeometricAnchor): PlacementStep {
  const placed = [...anchors, anchor];
  return placed.length >= MAX_DRAWING_POINTS
    ? { kind: 'finished', anchors: placed }
    : { kind: 'placing', anchors: placed };
}

/** Whether two anchors stand less than the ending distance apart in pane CSS px. */
function withinEndingDistance(host: ChartToolHost, first: GeometricAnchor, second: GeometricAnchor): boolean {
  const firstAt = screenPointOf(host.geometry, first, 'timePrice');
  const secondAt = screenPointOf(host.geometry, second, 'timePrice');
  if (firstAt === null || secondAt === null) {
    return false;
  }
  return Math.hypot(firstAt.x - secondAt.x, firstAt.y - secondAt.y) < ENDING_DISTANCE_PX;
}

/** Whether two anchors name one point: the same bar at the same price. An anchor without both parts names none. */
function anchorsNameOnePoint(first: GeometricAnchor, second: GeometricAnchor): boolean {
  const firstPoint = timePriceOf(first);
  const secondPoint = timePriceOf(second);
  if (firstPoint === undefined || secondPoint === undefined) {
    return false;
  }
  return firstPoint.timeMs === secondPoint.timeMs && firstPoint.price === secondPoint.price;
}

/**
 * Whether a polyline's anchors close its outline: a closed one stores its first point again as its last one,
 * which only an outline of the three points a closed area needs does.
 */
function anchorsCloseOutline(anchors: readonly GeometricAnchor[]): boolean {
  if (anchors.length < MIN_CLOSED_POINTS) {
    return false;
  }
  return anchorsNameOnePoint(anchors[0], anchors[anchors.length - 1]);
}

/**
 * The handles of a polyline: one per point, and a drag of either end that leaves it within the ending distance
 * of the other end closes the outline by standing its last point on its first one. A closed outline stores its
 * first point again as its last one, so its joint carries one handle only, whose drag moves both copies of it.
 */
export function polylineHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const handles = anchorHandles(context);
  if (!anchorsCloseOutline(context.anchors)) {
    return handles.map((handle, index) => withClosingDrag(handle, index, context.host));
  }
  const [jointHandle, ...cornerHandles] = handles.slice(0, handles.length - 1);
  return [withJointDrag(jointHandle), ...cornerHandles];
}

/** The handle on a closed outline's joint: its drag moves the joint and the closing copy the outline stores. */
function withJointDrag(handle: GeometricHandle): GeometricHandle {
  return {
    ...handle,
    onDrag: (startAnchors, target, barSeries) => {
      const dragged = handle.onDrag(startAnchors, target, barSeries);
      if (!anchorsCloseOutline(startAnchors)) {
        return [...dragged];
      }
      return [...dragged.slice(0, -1), dragged[0]];
    },
  };
}

/** One handle of a polyline, which closes the outline when its own drag brings the two ends together. */
function withClosingDrag(handle: GeometricHandle, index: number, host: ChartToolHost): GeometricHandle {
  return {
    ...handle,
    onDrag: (startAnchors, target, barSeries) =>
      closedOnEndsMeet(handle.onDrag(startAnchors, target, barSeries), index, host),
  };
}

/**
 * A polyline's points once one drag has moved them: the outline closes by standing its last point on its first
 * one whenever the drag brought the two ends within the ending distance of each other.
 */
function closedOnEndsMeet(
  anchors: readonly GeometricAnchor[],
  draggedIndex: number,
  host: ChartToolHost,
): GeometricAnchor[] {
  if (!closesOnDrag(anchors, draggedIndex, host)) {
    return [...anchors];
  }
  return [...anchors.slice(0, -1), anchors[0]];
}

/** Whether a drag of one anchor closes the outline: it moved an end of the three points a closed area needs. */
function closesOnDrag(anchors: readonly GeometricAnchor[], draggedIndex: number, host: ChartToolHost): boolean {
  const movesAnEnd = draggedIndex === 0 || draggedIndex === anchors.length - 1;
  if (!movesAnEnd || anchors.length < MIN_CLOSED_POINTS) {
    return false;
  }
  return withinEndingDistance(host, anchors[0], anchors[anchors.length - 1]);
}

/** What a multi-point tool paints and hits with: the pane points its anchors name, and the context they came from. */
export interface MultiPointDrawing {
  readonly context: GeometricDrawingContext;
  readonly points: readonly PanePoint[];
}

/** What one multi-point tool paints and hits: the outline both draw, filled and ended the way its own settings ask. */
export interface MultiPointInk {
  /** Paints the drawing at the pane points its anchors name, which are empty while the pane cannot place one. */
  paint(target: ChartDrawingPaintTarget, drawing: MultiPointDrawing): void;
  /** Whether a pane point selects the drawing, given the pane points its anchors name. */
  hitTest(x: number, y: number, drawing: MultiPointDrawing): boolean;
}

/** What one multi-point tool declares: how it is named, what its settings hold and how its presses end it. */
export interface MultiPointIdentity<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly toolbarStyle: NonNullable<ChartToolPlugin['toolbarStyle']>;
  readonly rules: ChartDrawingRules;
  readonly placementPress: NonNullable<GeometricToolSpec['placementPress']>;
  readonly handlesFor: (context: GeometricDrawingContext) => GeometricHandle[];
}

/**
 * One multi-point tool: the rail section, cursor, settings rows and drawing tool the path and the polyline share,
 * around the outline its own ink paints and hits. A placement may take as many presses as one record holds.
 */
export function createMultiPointPlugin<Id extends string>(
  identity: MultiPointIdentity<Id>,
  ink: MultiPointInk,
): ChartToolPlugin<Id> {
  const spec: GeometricToolSpec = {
    toolId: identity.id,
    pointCount: MAX_DRAWING_POINTS,
    anchorKind: 'timePrice',
    rules: identity.rules,
    paint: (target, context) => ink.paint(target, { context, points: shapeAnchorPoints(context) }),
    hitTest: (x, y, context) => ink.hitTest(x, y, { context, points: shapeAnchorPoints(context) }),
    handlesFor: identity.handlesFor,
    placementPress: identity.placementPress,
  };
  return {
    railGroup: SHAPE_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    // Neither tool binds a keyboard shortcut, so the shapes section is the one place a user picks them from.
    shortcut: undefined,
    id: identity.id,
    label: identity.label,
    icon: identity.icon,
    toolbarStyle: identity.toolbarStyle,
    inputs: identity.rules.inputs,
    styles: identity.rules.styles,
    points: identity.rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}

/**
 * The outline stroked in its border style: every point joined to the one after it, which for a closed outline
 * reaches back to its first point. Under two points there is no line to draw, and an outline holding a point the
 * pane cannot place is empty, so nothing is stroked at all.
 */
export function strokeOutline(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  border: LineDrawStyle,
): void {
  if (!border.visible || points.length < MIN_DRAWING_POINTS) {
    return;
  }
  const [first, ...rest] = points;
  ctx.save();
  applyLineStyle(ctx, border);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const point of rest) {
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * The segments an outline draws, in pane CSS px: every point joined to the one after it. A closed outline stores
 * its first point again as its last one, so the closing line is one of these segments and no special case.
 */
function outlineSegments(points: readonly PanePoint[]): PaneSegment[] {
  const segments: PaneSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    segments.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
  }
  return segments;
}

/** Whether the pane point lies within the hit tolerance of one of the segments an outline draws. */
export function nearOutline(x: number, y: number, points: readonly PanePoint[]): boolean {
  for (const segment of outlineSegments(points)) {
    if (nearSegment(x, y, segment)) {
      return true;
    }
  }
  return false;
}

/** Where a pane point sits against a polyline: on a segment it draws, inside the area it names, or nowhere near it. */
export function polylineHitRegion(x: number, y: number, points: readonly PanePoint[]): ShapeHitRegion {
  if (nearOutline(x, y, points)) {
    return 'outline';
  }
  if (pointInPolygon(x, y, points)) {
    return 'inside';
  }
  return null;
}
