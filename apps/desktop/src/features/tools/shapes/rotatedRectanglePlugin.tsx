import type { ChartToolPlugin } from '../chartToolPlugin';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPolygonShapePlugin } from './polygonShapePlugin';
import { rotatedRectangleCorners } from './shapeGeometry';

/**
 * The rotated rectangle: its first two anchors are the middle axis the rectangle is built around and its
 * third anchor sets how far the rectangle reaches either side of that axis, so the box turns with the axis
 * it was drawn along. A selected rotated rectangle shows one handle on each anchor.
 */

/** The colour the rotated rectangle's border starts in, which its background is a shade of. */
const ROTATED_RECTANGLE_COLOR = '#4caf50';

export const rotatedRectanglePlugin: ChartToolPlugin<'rotatedRectangle'> = createPolygonShapePlugin({
  id: 'rotatedRectangle',
  label: 'Rotated rectangle',
  color: ROTATED_RECTANGLE_COLOR,
  pointCount: 3,
  cornersOf: rotatedRectangleCornersOf,
  icon: {
    node: (
      <>
        <path d="M9.8 2.4 21.8 8.4 18.2 15.6 6.2 9.6Z" />
        <circle cx="8" cy="6" r="1.8" />
        <circle cx="20" cy="12" r="1.8" />
        <circle cx="12.2" cy="12.6" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

/** The rotated rectangle's four corners in pane CSS px, once its axis and its width anchor are placed. */
function rotatedRectangleCornersOf(points: readonly PanePoint[]): readonly PanePoint[] {
  return points.length === 3 ? rotatedRectangleCorners(points[0], points[1], points[2]) : [];
}
