import type { PanePoint } from '../geometry/lineGeometry';
import { boxHolds, type TextBlockBox } from './textBlock';

/**
 * The outline of a callout: the rounded box of a text block with one wedge reaching out to the point
 * the callout marks, as a single closed path. The box and the wedge are one outline, so a fill or a
 * stroke paints the callout whole and the border never crosses the wedge's own base.
 *
 * The box is cut into thirds each way, which places the wedge's base: a mark beside a side takes the
 * middle third of that side, a mark off a corner takes the rounding of that corner, which the wedge
 * replaces, and a mark inside the box draws the rounded box alone.
 */

/** How many parts the box is cut into along each side, which places the middle third's edges. */
const BOX_PARTS = 3;

/** Where a mark lies along one axis of the box: short of the box, inside it, or past it. */
type BoxSpan = 'short' | 'inside' | 'past';

/** One side of the box, named the way the pane shows it. */
type CalloutSide = 'top' | 'right' | 'bottom' | 'left';

/** One corner of the box, named the way the pane shows it. */
type CalloutCorner = 'topRight' | 'bottomRight' | 'bottomLeft' | 'topLeft';

/** The stretch of the box's border a wedge reaches out from: one side of it, or one corner. */
type CalloutAnchor = CalloutSide | CalloutCorner;

/** One step of a callout outline: the geometry a painter turns into canvas path commands. */
export type CalloutOutlineStep =
  | { readonly kind: 'move'; readonly to: PanePoint }
  | { readonly kind: 'line'; readonly to: PanePoint }
  /** An arc rounding `corner`, from the point the path stands on to `to`. */
  | { readonly kind: 'arc'; readonly corner: PanePoint; readonly radius: number; readonly to: PanePoint };

/** One side's flat run between the corner roundings, and the middle third a wedge beside it takes. */
interface CalloutSideRun {
  readonly from: PanePoint;
  readonly to: PanePoint;
  readonly baseFrom: PanePoint;
  readonly baseTo: PanePoint;
}

/** One rounded corner: the sharp corner it rounds, the ends of its arc and the radius. */
interface CalloutCornerArc {
  readonly corner: PanePoint;
  readonly from: PanePoint;
  readonly to: PanePoint;
  readonly radius: number;
}

/** The rounded box laid out for the outline: every side's flat run and every corner's arc. */
interface CalloutFrame {
  readonly sides: Readonly<Record<CalloutSide, CalloutSideRun>>;
  readonly corners: Readonly<Record<CalloutCorner, CalloutCornerArc>>;
}

/** A wedge reaching out from the box to a mark: its anchor on the border, its base there and its mark. */
interface CalloutWedge {
  readonly anchor: CalloutAnchor;
  readonly baseFrom: PanePoint;
  readonly baseTo: PanePoint;
  readonly point: PanePoint;
}

/** The box's border walked clockwise on the pane from the top side: each side, then the corner it meets. */
const BORDER_WALK: readonly { readonly side: CalloutSide; readonly corner: CalloutCorner }[] = [
  { side: 'top', corner: 'topRight' },
  { side: 'right', corner: 'bottomRight' },
  { side: 'bottom', corner: 'bottomLeft' },
  { side: 'left', corner: 'topLeft' },
];

/**
 * The stretch of border a mark's wedge reaches out from, read by where the mark lies across the box and
 * then where it lies down the box: beside a side takes that side, off a corner takes that corner, and
 * inside the box takes none.
 */
const WEDGE_ANCHORS: Readonly<Record<BoxSpan, Readonly<Record<BoxSpan, CalloutAnchor | null>>>> = {
  short: { short: 'topLeft', inside: 'left', past: 'bottomLeft' },
  inside: { short: 'top', inside: null, past: 'bottom' },
  past: { short: 'topRight', inside: 'right', past: 'bottomRight' },
};

/**
 * The callout's outline as the steps a painter traces: the rounded box walked clockwise from the top
 * side, with the wedge reaching out to the mark where the mark takes one. The last step returns to the
 * first point, so the outline is one closed path whatever the mark does.
 */
export function calloutOutlineOf(box: TextBlockBox, radius: number, point: PanePoint): readonly CalloutOutlineStep[] {
  const frame = frameOf(box, radius);
  const wedge = wedgeOf(frame, box, point);
  const steps: CalloutOutlineStep[] = [moveStep(frame.sides.top.from)];
  for (const { side, corner } of BORDER_WALK) {
    steps.push(...sideStepsOf(frame.sides[side], wedgeOn(wedge, side)));
    steps.push(...cornerStepsOf(frame.corners[corner], wedgeOn(wedge, corner)));
  }
  return steps;
}

/** Traces a callout outline onto a canvas as one path, which the caller fills and strokes once. */
export function traceCalloutOutline(ctx: CanvasRenderingContext2D, steps: readonly CalloutOutlineStep[]): void {
  ctx.beginPath();
  for (const step of steps) {
    traceStep(ctx, step);
  }
  // The steps already return to the starting point; closing joins the border there into one corner.
  ctx.closePath();
}

/**
 * Whether a spot lies in the callout: in the box, or in the wedge that reaches out to the mark. A mark
 * inside the box draws no wedge, so the box alone holds.
 */
export function calloutHolds(x: number, y: number, box: TextBlockBox, radius: number, point: PanePoint): boolean {
  if (boxHolds(box, x, y)) {
    return true;
  }
  const wedge = wedgeOf(frameOf(box, radius), box, point);
  return wedge !== null && wedgeHolds(wedge, x, y);
}

/** Adds one step of an outline to the canvas path. */
function traceStep(ctx: CanvasRenderingContext2D, step: CalloutOutlineStep): void {
  if (step.kind === 'move') {
    ctx.moveTo(step.to.x, step.to.y);
    return;
  }
  if (step.kind === 'line') {
    ctx.lineTo(step.to.x, step.to.y);
    return;
  }
  ctx.arcTo(step.corner.x, step.corner.y, step.to.x, step.to.y, step.radius);
}

/** The rounded box laid out for the outline, its corner radius held to at most half the shorter side. */
function frameOf(box: TextBlockBox, radius: number): CalloutFrame {
  const cornerRadius = Math.max(0, Math.min(radius, box.width / 2, box.height / 2));
  const left = box.x;
  const right = box.x + box.width;
  const top = box.y;
  const bottom = box.y + box.height;
  const topLeft = { x: left, y: top };
  const topRight = { x: right, y: top };
  const bottomRight = { x: right, y: bottom };
  const bottomLeft = { x: left, y: bottom };
  const sides: Record<CalloutSide, CalloutSideRun> = {
    top: sideRunOf(topLeft, topRight, cornerRadius),
    right: sideRunOf(topRight, bottomRight, cornerRadius),
    bottom: sideRunOf(bottomRight, bottomLeft, cornerRadius),
    left: sideRunOf(bottomLeft, topLeft, cornerRadius),
  };
  return {
    sides,
    corners: {
      topRight: cornerArcOf(topRight, sides.top, sides.right, cornerRadius),
      bottomRight: cornerArcOf(bottomRight, sides.right, sides.bottom, cornerRadius),
      bottomLeft: cornerArcOf(bottomLeft, sides.bottom, sides.left, cornerRadius),
      topLeft: cornerArcOf(topLeft, sides.left, sides.top, cornerRadius),
    },
  };
}

/** The arc that rounds one corner: from the end of the side before it to the start of the side after it. */
function cornerArcOf(
  corner: PanePoint,
  before: CalloutSideRun,
  after: CalloutSideRun,
  radius: number,
): CalloutCornerArc {
  return { corner, from: before.to, to: after.from, radius };
}

/**
 * One side's flat run, the stretch the two corner roundings leave of it, and the middle third a wedge
 * beside the side takes as its base. The base is held inside the flat run, so it never cuts into a
 * rounding.
 */
function sideRunOf(start: PanePoint, end: PanePoint, radius: number): CalloutSideRun {
  const span = Math.hypot(end.x - start.x, end.y - start.y);
  if (span === 0) {
    // A side of no length leaves no run and no middle third to lay out.
    return { from: start, to: start, baseFrom: start, baseTo: start };
  }
  const step = { x: (end.x - start.x) / span, y: (end.y - start.y) / span };
  return {
    from: alongSide(start, step, radius),
    to: alongSide(start, step, span - radius),
    baseFrom: alongSide(start, step, clamp(span / BOX_PARTS, radius, span - radius)),
    baseTo: alongSide(start, step, clamp((span * 2) / BOX_PARTS, radius, span - radius)),
  };
}

/** The point a distance along a side that starts at `start` and steps by `step` per pane px. */
function alongSide(start: PanePoint, step: PanePoint, distance: number): PanePoint {
  return { x: start.x + step.x * distance, y: start.y + step.y * distance };
}

/**
 * The wedge a mark draws: the stretch of border it reaches out from, the two ends of the base it takes
 * there and the mark it points at, or null while the mark lies inside the box.
 */
function wedgeOf(frame: CalloutFrame, box: TextBlockBox, point: PanePoint): CalloutWedge | null {
  const column = spanOf(point.x, box.x, box.x + box.width);
  const row = spanOf(point.y, box.y, box.y + box.height);
  const anchor = WEDGE_ANCHORS[column][row];
  if (anchor === null) {
    return null;
  }
  const [baseFrom, baseTo] = wedgeBaseOf(frame, anchor);
  return { anchor, baseFrom, baseTo, point };
}

/** Where a coordinate lies along one axis of the box: short of the box, inside it, or past it. */
function spanOf(value: number, start: number, end: number): BoxSpan {
  if (value < start) {
    return 'short';
  }
  if (value > end) {
    return 'past';
  }
  return 'inside';
}

/** The two ends of the base a wedge takes from the stretch of border it replaces, in walk order. */
function wedgeBaseOf(frame: CalloutFrame, anchor: CalloutAnchor): readonly [PanePoint, PanePoint] {
  if (isSideAnchor(anchor)) {
    const run = frame.sides[anchor];
    return [run.baseFrom, run.baseTo];
  }
  const arc = frame.corners[anchor];
  return [arc.from, arc.to];
}

/** Whether a stretch of the border is one of the box's sides rather than one of its corners. */
function isSideAnchor(anchor: CalloutAnchor): anchor is CalloutSide {
  return BORDER_WALK.some((leg) => leg.side === anchor);
}

/** The wedge, while it is the one reaching out from the stretch of border named. */
function wedgeOn(wedge: CalloutWedge | null, anchor: CalloutAnchor): CalloutWedge | null {
  return wedge !== null && wedge.anchor === anchor ? wedge : null;
}

/** The steps a side adds to the walk, the wedge taking the middle of the side where it reaches out from it. */
function sideStepsOf(run: CalloutSideRun, wedge: CalloutWedge | null): readonly CalloutOutlineStep[] {
  if (wedge === null) {
    return [lineStep(run.to)];
  }
  return [lineStep(wedge.baseFrom), lineStep(wedge.point), lineStep(wedge.baseTo), lineStep(run.to)];
}

/** The steps a corner adds to the walk: its rounding, or the wedge that replaces that rounding. */
function cornerStepsOf(arc: CalloutCornerArc, wedge: CalloutWedge | null): readonly CalloutOutlineStep[] {
  if (wedge === null) {
    return [arcStepOf(arc)];
  }
  // The walk already stands at the base's start, where the corner's rounding would have begun.
  return [lineStep(wedge.point), lineStep(wedge.baseTo)];
}

/** A step that starts the outline at a point. */
function moveStep(to: PanePoint): CalloutOutlineStep {
  return { kind: 'move', to };
}

/** A step that runs straight to a point. */
function lineStep(to: PanePoint): CalloutOutlineStep {
  return { kind: 'line', to };
}

/** The step around one corner: an arc for a rounded corner, a line for a box with no rounding. */
function arcStepOf(arc: CalloutCornerArc): CalloutOutlineStep {
  if (arc.radius === 0) {
    return lineStep(arc.corner);
  }
  return { kind: 'arc', corner: arc.corner, radius: arc.radius, to: arc.to };
}

/** Whether the spot lies in the wedge's triangle, its edges included. */
function wedgeHolds(wedge: CalloutWedge, x: number, y: number): boolean {
  const first = crossOf(wedge.baseFrom, wedge.point, x, y);
  const second = crossOf(wedge.point, wedge.baseTo, x, y);
  const third = crossOf(wedge.baseTo, wedge.baseFrom, x, y);
  return (first >= 0 && second >= 0 && third >= 0) || (first <= 0 && second <= 0 && third <= 0);
}

/** Which side of the directed edge from `start` to `end` a spot lies on: the sign of their cross product. */
function crossOf(start: PanePoint, end: PanePoint, x: number, y: number): number {
  return (end.x - start.x) * (y - start.y) - (end.y - start.y) * (x - start.x);
}

/** `value` held between `low` and `high`. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
