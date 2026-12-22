import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { anchorFromPointer, screenPointOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { applyLineStyle } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import type { LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  handleOf,
  paintTwoAnchorPreview,
  type GeometricDrawingContext,
  type GeometricHandle,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { arcBulgePointOf, arcHit, arcOf, arcTopBulgePointOf, type Arc } from './arcGeometry';
import { createShapePlugin, shapeAnchorPoints } from './polygonShapePlugin';
import { readShapeBackground, readShapeBorder } from './shapeSettings';

/**
 * The arc: its first two anchors are the ends of its chord and its third names the height the arc bulges to
 * on that side, so the arc is the 60 degree curve through those ends scaled across the chord to that height.
 * While only the chord's two ends are placed it previews the segment they name. A selected arc shows a handle
 * on each end of its chord and one on the top of its curve, whose drags set the third anchor.
 */

/** The colour the arc's border starts in, which its background is a shade of. */
const ARC_COLOR = '#e91e63';

/** How many presses place one arc: its chord's two ends, then a point off that chord. */
const ARC_ANCHOR_COUNT = 3;

/** Where each anchor of an arc sits in its anchors: the chord's two ends, then the point that sets the bulge. */
const CHORD_START_ANCHOR = 0;
const CHORD_END_ANCHOR = 1;
const BULGE_ANCHOR = 2;

/** The ids the arc's three handles are known by. */
const CHORD_START_HANDLE_ID = 'chordStart';
const CHORD_END_HANDLE_ID = 'chordEnd';
const ARC_TOP_HANDLE_ID = 'arcTop';

export const arcPlugin: ChartToolPlugin<'arc'> = createShapePlugin<'arc'>(
  {
    id: 'arc',
    label: 'Arc',
    color: ARC_COLOR,
    pointCount: ARC_ANCHOR_COUNT,
    icon: {
      node: (
        <>
          <path d="M4 18A9 9 0 0 1 22 18" />
          <circle cx="4" cy="18" r="1.8" />
          <circle cx="22" cy="18" r="1.8" />
          <circle cx="13" cy="9" r="1.8" />
        </>
      ),
      ...LINE_ICON_FRAME,
    },
  },
  { paint: paintArc, hitTest: hitArc, handlesFor: arcHandles },
);

/** The arc one drawing's anchors name in pane CSS px, or null while they name none yet. */
function arcOfDrawing(context: GeometricDrawingContext): Arc | null {
  const points = shapeAnchorPoints(context);
  if (points.length !== ARC_ANCHOR_COUNT) {
    return null;
  }
  return arcOf(points[CHORD_START_ANCHOR], points[CHORD_END_ANCHOR], points[BULGE_ANCHOR]);
}

/** The half-placed arc previews its chord, and a placed one is filled, stroked and done. */
function paintArc(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const arc = arcOfDrawing(context);
  if (arc === null) {
    paintTwoAnchorPreview(target, context, readShapeBorder(context.settings));
    return;
  }
  paintPlacedArc(target, context, arc);
}

/** One placed arc: its background filled between curve and chord, then its curve alone stroked over it. */
function paintPlacedArc(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, arc: Arc): void {
  const background = readShapeBackground(context.settings);
  if (background.visible) {
    fillArc(target.context, arc, background.color);
  }
  const border = readShapeBorder(context.settings);
  if (border.visible) {
    strokeArc(target.context, arc, border);
  }
}

/** The area between the arc's curve and its chord, filled in the shape's background colour. */
function fillArc(ctx: CanvasRenderingContext2D, arc: Arc, color: string): void {
  ctx.save();
  ctx.beginPath();
  traceArc(ctx, arc);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** The arc's curve in its stored border style; the chord that closes the fill is never stroked. */
function strokeArc(ctx: CanvasRenderingContext2D, arc: Arc, border: LineDrawStyle): void {
  ctx.save();
  applyLineStyle(ctx, border);
  ctx.beginPath();
  traceArc(ctx, arc);
  ctx.stroke();
  ctx.restore();
}

/** The arc's own path on the context, from one end of its curve to the other. */
function traceArc(ctx: CanvasRenderingContext2D, arc: Arc): void {
  if (arc.curve === null) {
    ctx.moveTo(arc.start.x, arc.start.y);
    ctx.lineTo(arc.end.x, arc.end.y);
    return;
  }
  const curve = arc.curve;
  ctx.ellipse(curve.x, curve.y, curve.radiusX, curve.radiusY, curve.rotation, curve.startAngle, curve.endAngle);
}

/** Whether a pane point selects an arc: its curve always, the area under it while the background is shown. */
function hitArc(x: number, y: number, context: GeometricDrawingContext): boolean {
  const arc = arcOfDrawing(context);
  if (arc === null) {
    return false;
  }
  const hit = arcHit(x, y, arc);
  if (hit === null) {
    return false;
  }
  return hit === 'outline' || readShapeBackground(context.settings).visible;
}

/** The handles an arc offers: one on each end of its chord, and one on the top of its curve. */
function arcHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const arc = arcOfDrawing(context);
  if (arc === null) {
    return [];
  }
  return [
    handleOf(CHORD_START_HANDLE_ID, arc.start, 'circle', chordEndDrag(context, arc, CHORD_START_ANCHOR)),
    handleOf(CHORD_END_HANDLE_ID, arc.end, 'circle', chordEndDrag(context, arc, CHORD_END_ANCHOR)),
    handleOf(ARC_TOP_HANDLE_ID, arc.top, 'circle', arcTopDrag(context, arc)),
  ];
}

/**
 * The drag of a handle on one end of the arc's chord: that end follows the pointer and the bulge is set
 * again at the arc's own height off the chord the two ends now name, so the arc keeps its height and side.
 */
function chordEndDrag(context: GeometricDrawingContext, arc: Arc, anchorIndex: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) => {
    const movedEnd = screenPointOf(context.host.geometry, target, 'timePrice');
    if (movedEnd === null) {
      return [...startAnchors];
    }
    const [chordStart, chordEnd] = chordAfterEndDrag(arc, anchorIndex, movedEnd);
    const bulge = arcBulgePointOf(chordStart, chordEnd, arc.height);
    return arcAnchorsAfterDrag(context, startAnchors, anchorIndex, target, bulge);
  };
}

/** The chord an arc's end drag names: the dragged end at the pointer, the other end where it was. */
function chordAfterEndDrag(arc: Arc, anchorIndex: number, movedEnd: PanePoint): readonly [PanePoint, PanePoint] {
  if (anchorIndex === CHORD_START_ANCHOR) {
    return [movedEnd, arc.end];
  }
  return [arc.start, movedEnd];
}

/** The drag of the handle on the arc's top: it sets the bulge to the pointer's own distance off the chord. */
function arcTopDrag(context: GeometricDrawingContext, arc: Arc): GeometricHandle['onDrag'] {
  return (startAnchors, target) => {
    const movedTop = screenPointOf(context.host.geometry, target, 'timePrice');
    if (movedTop === null) {
      return [...startAnchors];
    }
    const bulge = arcTopBulgePointOf(arc, movedTop);
    return arcAnchorsAfterDrag(context, startAnchors, BULGE_ANCHOR, target, bulge);
  };
}

/**
 * The anchors an arc holds once a drag moved the anchor at `anchorIndex` to the pointer's anchor and set the
 * bulge to `bulge`: the anchor the drag left alone stays where it was, and nothing moves while the host
 * cannot place the bulge.
 */
function arcAnchorsAfterDrag(
  context: GeometricDrawingContext,
  startAnchors: readonly GeometricAnchor[],
  anchorIndex: number,
  movedAnchor: GeometricAnchor,
  bulge: PanePoint | null,
): GeometricAnchor[] {
  const bulgeAnchor = bulge === null ? null : anchorFromPointer(context.host, bulge.x, bulge.y, 'timePrice');
  if (bulgeAnchor === null) {
    return [...startAnchors];
  }
  return startAnchors.map((anchor, position) => {
    if (position === anchorIndex) {
      return movedAnchor;
    }
    return position === BULGE_ANCHOR ? bulgeAnchor : anchor;
  });
}
