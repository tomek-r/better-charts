import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { arcWedgeOf, edgeEnd, edgeLengthOf, nearArcWedge, type PaneArcWedge } from '../geometry/arcWedge';
import type { PanePoint } from '../geometry/lineGeometry';

/**
 * The pane geometry of the Fib wedge: the length both of its edges share, the arc each level draws round A,
 * the slice between neighbouring levels, the point each level's label starts at and the hits those arcs and
 * those slices answer. Everything is in pane CSS px, where x grows right and y grows down.
 */

/** The three anchors of a wedge on the pane: A, the centre of its arcs, and the B and C that aim its edges. */
export interface FibWedgeAnchors {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
  readonly pointC: PanePoint;
}

/** One shown level of a wedge placed on the pane: the coefficient it sits at, its colour and its arc. */
export interface PaneFibWedgeLevel {
  readonly value: number;
  readonly color: string;
  readonly arc: PaneArcWedge;
}

/** The region one shown level shades: the slice between its arc and the level inside it, or down to A. */
export interface FibWedgeSlice {
  readonly wedge: PaneArcWedge;
  readonly color: string;
}

/** The radius a slice that reaches the centre has, in pane CSS px: the innermost slice fills down to A. */
const CENTRE_RADIUS = 0;

/** How long both of the wedge's edges are: the pane distance from A to B. */
export function fibWedgeRadius(anchors: FibWedgeAnchors): number {
  return edgeLengthOf(anchors.pointA, anchors.pointB);
}

/**
 * The far end of the wedge's second edge: from A towards C, as far from A as B is. C only aims that edge,
 * so the wedge comes out the same width wherever along that direction C sits.
 */
export function fibWedgeSecondEnd(anchors: FibWedgeAnchors): PanePoint {
  return edgeEnd(anchors.pointA, anchors.pointC, fibWedgeRadius(anchors));
}

/**
 * The arc one level draws: round A, as far as the edge A-B times the level's coefficient reaches, from the
 * edge A-B over to the edge A-C the short way round. Null while there is no arc to draw: a level on A, an
 * edge with no length, or two edges that run the same way, which leaves the trend lines on their own.
 */
export function fibWedgeArcOf(anchors: FibWedgeAnchors, coefficient: number): PaneArcWedge | null {
  const radius = fibWedgeRadius(anchors) * Math.abs(coefficient);
  return arcWedgeOf(anchors.pointA, edgeEnd(anchors.pointA, anchors.pointB, radius), anchors.pointC);
}

/** Where a level's label starts: the point of its arc's bisector at the level's own radius. */
export function fibWedgeLabelPoint(arc: PaneArcWedge): PanePoint {
  const angle = arc.startAngle + arc.sweepAngle / 2;
  const offsetX = arc.outerRadius * Math.cos(angle);
  const offsetY = arc.outerRadius * Math.sin(angle);
  return { x: arc.centre.x + offsetX, y: arc.centre.y + offsetY };
}

/**
 * The slices a wedge shades, innermost first: the slice down to A in the innermost shown level's colour,
 * then the slice between each level and the one inside it in the outer level's colour. No opacity shades
 * no slice, so only a shaded slice is ever hit.
 */
export function fibWedgeSlicesOf(levels: readonly PaneFibWedgeLevel[], bandOpacityPercent: number): FibWedgeSlice[] {
  if (bandOpacityPercent <= 0) {
    return [];
  }
  const ordered = [...levels].sort((left, right) => Math.abs(left.value) - Math.abs(right.value));
  return ordered.map((level, index) => ({
    wedge: { ...level.arc, innerRadius: sliceInnerRadiusOf(ordered, index) },
    color: withOpacityPercent(level.color, bandOpacityPercent),
  }));
}

/**
 * Whether a pane point selects a wedge drawing: on one of its levels' arcs, or inside one of the slices
 * those levels shade while the background is on.
 */
export function nearFibWedge(
  x: number,
  y: number,
  levels: readonly PaneFibWedgeLevel[],
  bandOpacityPercent: number,
): boolean {
  if (levels.some((level) => nearArcWedge(arcRimOf(level.arc), x, y))) {
    return true;
  }
  return fibWedgeSlicesOf(levels, bandOpacityPercent).some((slice) => nearArcWedge(slice.wedge, x, y));
}

/**
 * One level's arc as the slice whose two radii meet: the rim of that slice is the arc itself, so the
 * slice's own hit test answers a press on the arc itself and not on the ground it covers.
 */
function arcRimOf(arc: PaneArcWedge): PaneArcWedge {
  return { ...arc, innerRadius: arc.outerRadius };
}

/** The radius one slice's inner edge sits at: the level inside it, or A for the innermost slice. */
function sliceInnerRadiusOf(levels: readonly PaneFibWedgeLevel[], index: number): number {
  if (index === 0) {
    return CENTRE_RADIUS;
  }
  return levels[index - 1].arc.outerRadius;
}
