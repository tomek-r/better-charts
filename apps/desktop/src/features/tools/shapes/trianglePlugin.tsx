import type { ChartToolPlugin } from '../chartToolPlugin';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPolygonShapePlugin } from './polygonShapePlugin';

/**
 * The triangle: its three anchors are its three corners, the polygon between them filled in the triangle's
 * background and its outline stroked over the fill. A selected triangle shows one handle on each corner.
 */

/** The colour the triangle's border starts in, which its background is a shade of. */
const TRIANGLE_COLOR = '#089981';

export const trianglePlugin: ChartToolPlugin<'triangle'> = createPolygonShapePlugin({
  id: 'triangle',
  label: 'Triangle',
  color: TRIANGLE_COLOR,
  pointCount: 3,
  cornersOf: triangleCornersOf,
  icon: {
    node: (
      <>
        <path d="M13 6.6 19.8 19.6 6.2 19.6Z" />
        <circle cx="13" cy="4" r="1.8" />
        <circle cx="22" cy="21" r="1.8" />
        <circle cx="4" cy="21" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

/** The triangle's three corners in pane CSS px, once all three of its anchors are placed. */
function triangleCornersOf(points: readonly PanePoint[]): readonly PanePoint[] {
  return points.length === 3 ? points : [];
}
