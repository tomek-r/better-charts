import { TEXT_ALIGN_CLEARANCE } from '../geometry/canvasDraw';
import { pointInPolygon, type PanePoint } from '../geometry/lineGeometry';
import type { TextHorizontalAlign, TextVerticalAlign } from '../geometry/lineSettingsSchemas';

/**
 * The geometry the arrow drawings are built on, on its own: the outline of an arrow marker between two
 * anchors, the body and the box of the two arrow marks, and where each of their texts stands. Everything
 * here works in pane CSS px, y growing down, and paints nothing, so every shape can be worked out by hand.
 */

/** A pane box, as the area a press between its edges selects. */
export interface PaneBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The side of a reference point a text stands on, away from the arrow it labels. */
export type ArrowTextSide = 'above' | 'below' | 'left' | 'right';

/**
 * Where a drawing's text stands: the point the canvas painter aligns the block against, and the corner of
 * the block it aligns there, so the block hangs clear of the reference point on the side it takes.
 */
export interface ArrowTextPlacement {
  readonly x: number;
  readonly y: number;
  readonly vAlign: TextVerticalAlign;
  readonly hAlign: TextHorizontalAlign;
}

/** One point of a shape that hangs off a point along an axis: so far along it and so far across it. */
interface AxisOffset {
  readonly along: number;
  readonly across: number;
}

/** How a marker is drawn: the outline of its body and the width it is stroked at, or the disc it becomes. */
export type ArrowMarkerShape =
  | { readonly kind: 'outline'; readonly vertices: readonly PanePoint[]; readonly lineWidth: number }
  | { readonly kind: 'disc'; readonly centre: PanePoint; readonly radius: number };

/** Which way an arrow mark points; its body hangs away from the way it points. */
export type ArrowMarkFacing = 'up' | 'down';

/** How far an arrow marker's text stands from its tail, in pane CSS px. */
const MARKER_TEXT_GAP_PX = 10;
/** The length of the head a short marker carries, in pane CSS px, and the shortest marker drawn. */
const MARKER_SHORT_HEAD_LENGTH_PX = 18;
const MARKER_MIN_DRAWN_LENGTH_PX = 22;
/** The distance at which a marker's head starts to grow with it, in pane CSS px. */
const MARKER_GROWING_HEAD_FROM_PX = 92;
/** The share of its length a growing marker's head takes, and the longest head it takes. */
const MARKER_HEAD_LENGTH_SHARE = 0.25;
const MARKER_HEAD_MAX_LENGTH_PX = 106;
/** The most of its length a marker's head may take, which keeps the body standing behind it. */
const MARKER_HEAD_MAX_LENGTH_SHARE = 0.9;
/** How far a head's corners spread from the marker's axis, as a multiple of the head's length. */
const MARKER_HEAD_SPREAD = 1.22;
/** How far the barbs stand out towards the tip, as a share of the head, once the marker is long enough. */
const MARKER_BARB_SHARE = 0.1;
const MARKER_BARB_FROM_LENGTH_PX = 35;
/** The share of its length a marker's outline is stroked at, and the widths it is held between. */
const MARKER_STROKE_WIDTH_SHARE = 0.02;
const MARKER_STROKE_MIN_WIDTH_PX = 2;
const MARKER_STROKE_MAX_WIDTH_PX = 5;
/** The radius of the disc a marker whose two anchors name one point is drawn as, in pane CSS px. */
const MARKER_DISC_RADIUS_PX = 9;
/** The length of a mark's head from its tip, in pane CSS px, and its half width there. */
const MARK_HEAD_LENGTH_PX = 12;
const MARK_HEAD_HALF_WIDTH_PX = 9.75;
/** How far a mark's stem reaches from its tip, and its half width. */
const MARK_STEM_LENGTH_PX = 22;
const MARK_STEM_HALF_WIDTH_PX = 5;
/** How far a mark's text stands from its tip, in pane CSS px. */
const MARK_TEXT_GAP_PX = 20;

/** The head length of a marker whose anchors are `length` px apart. */
export function markerHeadLengthOf(length: number): number {
  if (length < MARKER_GROWING_HEAD_FROM_PX) {
    return MARKER_SHORT_HEAD_LENGTH_PX;
  }
  const grown = clamp(length * MARKER_HEAD_LENGTH_SHARE, MARKER_SHORT_HEAD_LENGTH_PX, MARKER_HEAD_MAX_LENGTH_PX);
  return Math.min(grown, length * MARKER_HEAD_MAX_LENGTH_SHARE);
}

/** The width a marker's outline is stroked at: two percent of its length, held between 2 and 5 px. */
export function markerStrokeWidthOf(length: number): number {
  const width = Math.round(length * MARKER_STROKE_WIDTH_SHARE);
  return clamp(width, MARKER_STROKE_MIN_WIDTH_PX, MARKER_STROKE_MAX_WIDTH_PX);
}

/** The shape a marker between two anchors is drawn as; one whose anchors name no direction is a disc. */
export function markerShapeOf(tail: PanePoint, tip: PanePoint): ArrowMarkerShape {
  const length = Math.hypot(tip.x - tail.x, tip.y - tail.y);
  if (length === 0) {
    return { kind: 'disc', centre: tail, radius: MARKER_DISC_RADIUS_PX };
  }
  const axis = axisOf(tail, tip, length);
  // A marker shorter than the shortest one drawn is stretched back from the tip it was placed at.
  const drawn = Math.max(length, MARKER_MIN_DRAWN_LENGTH_PX);
  const drawnTail = { x: tip.x - axis.x * drawn, y: tip.y - axis.y * drawn };
  const offsets = markerOutlineOffsets(drawn, markerHeadLengthOf(length), markerBarbShareOf(length));
  return {
    kind: 'outline',
    vertices: offsets.map((offset) => offsetPointOf(drawnTail, axis, offset)),
    lineWidth: markerStrokeWidthOf(length),
  };
}

/** Whether a press selects the marker: inside the outline's area, or on the disc it is drawn as. */
export function markerHits(x: number, y: number, shape: ArrowMarkerShape): boolean {
  if (shape.kind === 'disc') {
    return Math.hypot(x - shape.centre.x, y - shape.centre.y) <= shape.radius;
  }
  return pointInPolygon(x, y, shape.vertices);
}

/** The side of its tail a marker's text stands on, which is the side away from its tip. */
export function markerTextSideOf(tail: PanePoint, tip: PanePoint): ArrowTextSide {
  const across = tip.x - tail.x;
  const down = tip.y - tail.y;
  // A marker whose anchors name one point has no direction, and reads as an angle of zero does.
  if (across === 0 && down === 0) {
    return 'above';
  }
  // The angle t = atan2(across, down) reads above the tail while |t| < 45 deg, which is exactly the tip
  // standing below the tail and no further across than down, and below it while |t| > 135 deg, the same
  // measure the other way up; a tip between the two stands beside it, on the tail's side the tip is not.
  if (down > 0 && Math.abs(across) < down) {
    return 'above';
  }
  if (down < 0 && Math.abs(across) < -down) {
    return 'below';
  }
  return across > 0 ? 'left' : 'right';
}

/** Where a marker's text stands: its block ten pixels clear of its tail, on the side away from its tip. */
export function markerTextAt(tail: PanePoint, tip: PanePoint): ArrowTextPlacement {
  return textPlacementOf(tail, markerTextSideOf(tail, tip), MARKER_TEXT_GAP_PX);
}

/** The body of an arrow mark: an arrowhead from the tip and a stem beyond it, as one closed outline. */
export function markBodyOutline(tip: PanePoint, facing: ArrowMarkFacing): readonly PanePoint[] {
  const hang = facing === 'up' ? 1 : -1;
  return markBodyOffsets().map((offset) => ({ x: tip.x + offset.across, y: tip.y + hang * offset.along }));
}

/** The box a press selects a mark by: as wide as its head and as long as its body, standing off its tip. */
export function markHitBox(tip: PanePoint, facing: ArrowMarkFacing): PaneBox {
  const far = tip.y + (facing === 'up' ? MARK_STEM_LENGTH_PX : -MARK_STEM_LENGTH_PX);
  return {
    left: tip.x - MARK_HEAD_HALF_WIDTH_PX,
    top: Math.min(tip.y, far),
    right: tip.x + MARK_HEAD_HALF_WIDTH_PX,
    bottom: Math.max(tip.y, far),
  };
}

/** Whether a press lands inside the box a mark is selected by. */
export function markHits(x: number, y: number, tip: PanePoint, facing: ArrowMarkFacing): boolean {
  const box = markHitBox(tip, facing);
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/** Where a mark's text stands: its block centred twenty pixels clear of the tip, on the side its body hangs. */
export function markTextAt(tip: PanePoint, facing: ArrowMarkFacing): ArrowTextPlacement {
  return textPlacementOf(tip, facing === 'up' ? 'below' : 'above', MARK_TEXT_GAP_PX);
}

/** The unit vector from one pane point to another, which is the axis a marker's body runs along. */
function axisOf(from: PanePoint, to: PanePoint, length: number): PanePoint {
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

/** The marker's outline as offsets from its drawn tail: one side's barbs, its tip, then the other side's. */
function markerOutlineOffsets(drawn: number, head: number, barbShare: number): readonly AxisOffset[] {
  const barbAlong = drawn - head;
  const notchAlong = barbAlong + head * barbShare;
  const barbAcross = (MARKER_HEAD_SPREAD * head) / 2;
  const notchAcross = (MARKER_HEAD_SPREAD * head) / 4;
  return [
    { along: 0, across: 0 },
    { along: notchAlong, across: notchAcross },
    { along: barbAlong, across: barbAcross },
    { along: drawn, across: 0 },
    { along: barbAlong, across: -barbAcross },
    { along: notchAlong, across: -notchAcross },
  ];
}

/** How far a marker's barbs stand out towards its tip, which is nothing until it is long enough for them. */
function markerBarbShareOf(length: number): number {
  return length >= MARKER_BARB_FROM_LENGTH_PX ? MARKER_BARB_SHARE : 0;
}

/** The body's offsets from its tip: the tip, its head's two corners, then its stem's two corners. */
function markBodyOffsets(): readonly AxisOffset[] {
  return [
    { along: 0, across: 0 },
    { along: MARK_HEAD_LENGTH_PX, across: MARK_HEAD_HALF_WIDTH_PX },
    { along: MARK_STEM_LENGTH_PX, across: MARK_STEM_HALF_WIDTH_PX },
    { along: MARK_STEM_LENGTH_PX, across: -MARK_STEM_HALF_WIDTH_PX },
    { along: MARK_HEAD_LENGTH_PX, across: -MARK_HEAD_HALF_WIDTH_PX },
  ];
}

/** The pane point an offset along an axis and across it names, measured from the point it hangs off. */
function offsetPointOf(origin: PanePoint, axis: PanePoint, offset: AxisOffset): PanePoint {
  return {
    x: origin.x + offset.along * axis.x - offset.across * axis.y,
    y: origin.y + offset.along * axis.y + offset.across * axis.x,
  };
}

/**
 * One text block placed a gap away from a point, aligned at the corner of the block that faces it. The shared
 * painter stands a block aligned to the top or the bottom of its line TEXT_ALIGN_CLEARANCE further off that
 * line than the point it is handed, so above and below the point handed over sits that much nearer the point
 * the block clears, which leaves the block standing exactly the gap the placement names; beside it, no
 * clearance is added.
 */
function textPlacementOf(at: PanePoint, side: ArrowTextSide, gap: number): ArrowTextPlacement {
  if (side === 'above') {
    return { x: at.x, y: at.y - gap + TEXT_ALIGN_CLEARANCE, vAlign: 'top', hAlign: 'center' };
  }
  if (side === 'below') {
    return { x: at.x, y: at.y + gap - TEXT_ALIGN_CLEARANCE, vAlign: 'bottom', hAlign: 'center' };
  }
  if (side === 'left') {
    return { x: at.x - gap, y: at.y, vAlign: 'middle', hAlign: 'right' };
  }
  return { x: at.x + gap, y: at.y, vAlign: 'middle', hAlign: 'left' };
}

/** A number held between two bounds. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
