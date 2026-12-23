import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import { anchorFromPointer, screenPointOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { drawStyledSegment } from '../geometry/canvasDraw';
import { distanceToSegment, HIT_TOLERANCE_PX, screenAngleDegrees, type PanePoint } from '../geometry/lineGeometry';
import type { LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBlock,
} from '../geometry/pointDrawingTool';
import { NOTE_ANCHOR_KIND, noteAnchorAt } from './noteDrawing';
import { boxHolds, layoutTextBlock, type TextBlockBox, type TextBlockLayout, type TextBlockLook } from './textBlock';

/**
 * What the leader notes share: a point and a label pressed one after the other and joined by a line, the
 * side the label stands on away from that line, the box and the editor origin that side gives it, the paint
 * and the hit of the line and the dot its point carries, the two handles, the anchors a body drag moves and
 * the 45 degree snap Shift holds.
 */

/** A leader places two anchors: the point first, the label second. */
export const LEADER_POINT_COUNT = 2;

/** Where each of a leader's two anchors sits in its drawing. */
const LEADER_POINT_INDEX = 0;
const LEADER_LABEL_INDEX = 1;

/** The handle ids of the leader's two anchors. */
const LEADER_POINT_HANDLE_ID = 'point';
const LEADER_LABEL_HANDLE_ID = 'label';

/** The radius of the dot the leader's point carries, in pane CSS px. */
const LEADER_POINT_DOT_RADIUS = 2;

/** How far off the horizontal or the vertical a line may run and still keep its label on that side, in degrees. */
const LEADER_SIDE_SPAN_DEGREES = 45;
/** A half turn, in degrees: the angle a line pointing left runs at. */
const HALF_TURN_DEGREES = 180;
/** The steps Shift snaps a moving point to, in degrees. */
const LEADER_SNAP_STEP_DEGREES = 45;
const RADIANS_PER_DEGREE = Math.PI / 180;
const FULL_TURN_RADIANS = Math.PI * 2;

/** Where a leader's label stands against the line running from its point to it. */
export type LeaderLabelSide = 'right' | 'left' | 'above' | 'below';

/**
 * What a leader's label holds and is laid out with: its text, the placeholder that stands in while the
 * text is blank, and its look, which each note reads from its own rows.
 */
export interface LeaderLabel {
  readonly text: string;
  /** The text the label shows while its own text is blank; omitted shows no placeholder. */
  readonly placeholder?: string;
  readonly look: TextBlockLook;
}

/** Reads the label of one leader note from the settings it is shown with. */
export type LeaderLabelReader = (settings: SettingValues) => LeaderLabel;

/** One leader note as its paint, hit test, editor, handles and drags read it. */
export interface LeaderLayout {
  /** The pane points of the two anchors, the point first and the label second. */
  readonly points: readonly [PanePoint, PanePoint];
  /** The label's text, placeholder and look. */
  readonly label: LeaderLabel;
  /** The label's text laid out, which the box that holds it is sized from. */
  readonly textLayout: TextBlockLayout;
  /** The box the label covers on the side it stands on. */
  readonly box: TextBlockBox;
  /** The side of the point the label stands on. */
  readonly side: LeaderLabelSide;
}

/**
 * The part of the editor's own box that stays on the label's point, per side: its left end beside a label
 * beginning there, its right end beside one ending there, its bottom end above it and its top end below.
 */
export const LEADER_EDITOR_ORIGIN: Record<LeaderLabelSide, GeometricTextBlock['origin']> = {
  right: { x: 0, y: 0.5 },
  left: { x: 1, y: 0.5 },
  above: { x: 0.5, y: 1 },
  below: { x: 0.5, y: 0 },
};

/**
 * The pane points of a leader's two anchors, the point first and the label second, or null while either of
 * them is off the pane.
 */
export function leaderPointsOf(context: GeometricDrawingContext): readonly [PanePoint, PanePoint] | null {
  const point = noteAnchorAt(context, LEADER_POINT_INDEX);
  const label = noteAnchorAt(context, LEADER_LABEL_INDEX);
  return point === null || label === null ? null : [point.point, label.point];
}

/**
 * The side a leader's label stands on, read from the screen angle of the line: within 45 degrees of right
 * the label begins at its point, of left it ends there, of up it is centred above and of down centred below.
 * A line at exactly 45 degrees takes the horizontal side, and two points on one spot count as right.
 */
export function leaderLabelSideOf(point: PanePoint, label: PanePoint): LeaderLabelSide {
  const angle = screenAngleDegrees(point.x, point.y, label.x, label.y);
  if (Math.abs(angle) <= LEADER_SIDE_SPAN_DEGREES) {
    return 'right';
  }
  if (Math.abs(angle) >= HALF_TURN_DEGREES - LEADER_SIDE_SPAN_DEGREES) {
    return 'left';
  }
  return angle > 0 ? 'above' : 'below';
}

/** The box a label covers on the side it stands on: starting at its point or ending there, centred on its height. */
export function leaderLabelBoxAt(label: PanePoint, layout: TextBlockLayout, side: LeaderLabelSide): TextBlockBox {
  const centredX = label.x - layout.width / 2;
  const centredY = label.y - layout.height / 2;
  if (side === 'right') {
    return { x: label.x, y: centredY, width: layout.width, height: layout.height };
  }
  if (side === 'left') {
    return { x: label.x - layout.width, y: centredY, width: layout.width, height: layout.height };
  }
  if (side === 'above') {
    return { x: centredX, y: label.y - layout.height, width: layout.width, height: layout.height };
  }
  return { x: centredX, y: label.y, width: layout.width, height: layout.height };
}

/** One leader note measured: its two points, its label's box and the side that label stands on. */
export function leaderLayoutOf(context: GeometricDrawingContext, readLabel: LeaderLabelReader): LeaderLayout | null {
  const points = leaderPointsOf(context);
  if (points === null) {
    return null;
  }
  const label = readLabel(context.settings);
  const textLayout = layoutTextBlock(shownLabelTextOf(label), label.look);
  const side = leaderLabelSideOf(points[0], points[1]);
  return { points, label, textLayout, side, box: leaderLabelBoxAt(points[1], textLayout, side) };
}

/** The text a label shows: its placeholder while its own text is blank, and its own text otherwise. */
export function shownLabelTextOf(label: LeaderLabel): string {
  if (label.text.trim() !== '' || label.placeholder === undefined) {
    return label.text;
  }
  return label.placeholder;
}

/**
 * Paints a leader's mark: the line joining its point to its label in the tool's line style, and the dot its
 * point carries in the line's own colour. A hidden line paints neither.
 */
export function paintLeaderMark(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  style: LineDrawStyle,
): void {
  const points = leaderPointsOf(context);
  if (points === null || !style.visible) {
    return;
  }
  drawStyledSegment(target.context, points[0].x, points[0].y, points[1].x, points[1].y, style);
  paintLeaderPointDot(target.context, points[0], style.color);
}

/** The dot the leader's point carries, in the colour of the line that joins it to the label. */
function paintLeaderPointDot(ctx: CanvasRenderingContext2D, at: PanePoint, color: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(at.x, at.y, LEADER_POINT_DOT_RADIUS, 0, FULL_TURN_RADIANS);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** The hit test of a leader whose label reads through `readLabel`: a press on the label's box or on the line. */
export function leaderHitTestOf(
  readLabel: LeaderLabelReader,
): (x: number, y: number, context: GeometricDrawingContext) => boolean {
  return (x, y, context) => {
    const leader = leaderLayoutOf(context, readLabel);
    return leader !== null && leaderHolds(x, y, leader);
  };
}

/** Whether the pointer at (x, y) rests on the label's box or within the hit tolerance of the line. */
function leaderHolds(x: number, y: number, leader: LeaderLayout): boolean {
  if (boxHolds(leader.box, x, y)) {
    return true;
  }
  const [point, labelPoint] = leader.points;
  return distanceToSegment(x, y, point.x, point.y, labelPoint.x, labelPoint.y) <= HIT_TOLERANCE_PX;
}

/** The two handles a selected leader shows: one on its point and one on its label. */
export function leaderHandlesFor(context: GeometricDrawingContext): GeometricHandle[] {
  const points = leaderPointsOf(context);
  if (points === null) {
    return [];
  }
  return [
    leaderAnchorHandle(LEADER_POINT_HANDLE_ID, LEADER_POINT_INDEX, points[0]),
    leaderAnchorHandle(LEADER_LABEL_HANDLE_ID, LEADER_LABEL_INDEX, points[1]),
  ];
}

/**
 * One of a leader's handles: a drag through it moves its own anchor alone, and while Shift is held that
 * anchor snaps around the other one, so the line runs at 45 degrees and keeps the length it has.
 */
function leaderAnchorHandle(id: string, movingIndex: number, at: PanePoint): GeometricHandle {
  const fixedIndex = movingIndex === LEADER_POINT_INDEX ? LEADER_LABEL_INDEX : LEADER_POINT_INDEX;
  return {
    ...anchorDragHandle(id, movingIndex, at),
    shiftDragTarget: (pointer, startAnchors, host) => {
      if (fixedIndex >= startAnchors.length) {
        return null;
      }
      return leaderSnappedAnchorOf(host, startAnchors[fixedIndex], pointer);
    },
  };
}

/**
 * The body drag hook of a leader whose label reads through `readLabel`: a press on the label's box moves the
 * label's anchor alone, and a press anywhere else on the drawing moves both anchors by the same travel.
 */
export function leaderBodyDragAnchorsOf(
  readLabel: LeaderLabelReader,
): (x: number, y: number, context: GeometricDrawingContext) => readonly number[] | null {
  return (x, y, context) => {
    const leader = leaderLayoutOf(context, readLabel);
    return leader !== null && boxHolds(leader.box, x, y) ? [LEADER_LABEL_INDEX] : null;
  };
}

/** The anchor a leader's second press keeps while Shift is held: the pressed anchor snapped around the first. */
export function leaderShiftPlacementAnchor(
  anchor: GeometricAnchor,
  placedAnchors: readonly GeometricAnchor[],
  host: ChartToolHost,
): GeometricAnchor | null {
  if (placedAnchors.length === 0) {
    return null;
  }
  return leaderSnappedAnchorOf(host, placedAnchors[LEADER_POINT_INDEX], anchor);
}

/** The anchor a moving point takes while Shift is held: the pointer's own anchor snapped around a fixed one. */
function leaderSnappedAnchorOf(
  host: ChartToolHost,
  fixed: GeometricAnchor,
  moving: GeometricAnchor,
): GeometricAnchor | null {
  const fixedPoint = screenPointOf(host.geometry, fixed, NOTE_ANCHOR_KIND);
  const movingPoint = screenPointOf(host.geometry, moving, NOTE_ANCHOR_KIND);
  if (fixedPoint === null || movingPoint === null) {
    return null;
  }
  const snapped = leaderSnappedPointOf(fixedPoint, movingPoint);
  return anchorFromPointer(host, snapped.x, snapped.y, NOTE_ANCHOR_KIND);
}

/**
 * The pane point Shift snaps a moving point to: the line runs from the fixed point at the nearest multiple of
 * 45 degrees on screen, at the length the pointer holds it at.
 */
export function leaderSnappedPointOf(fixed: PanePoint, moving: PanePoint): PanePoint {
  const length = Math.hypot(moving.x - fixed.x, moving.y - fixed.y);
  const degrees = screenAngleDegrees(fixed.x, fixed.y, moving.x, moving.y);
  const turn = Math.round(degrees / LEADER_SNAP_STEP_DEGREES) * LEADER_SNAP_STEP_DEGREES * RADIANS_PER_DEGREE;
  return { x: fixed.x + Math.cos(turn) * length, y: fixed.y - Math.sin(turn) * length };
}
