import type { ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf } from '../geometry/anchorPoint';
import { anchorDragHandle, type GeometricDrawingContext, type GeometricHandle } from '../geometry/pointDrawingTool';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { ellipseOf, ellipseSidePoints, type Oval } from './ovalGeometry';
import { createOvalShapePlugin, ovalOfDrawing } from './ovalShapePlugin';

/**
 * The ellipse: its first two anchors are one whole axis, and the distance of its third anchor from that axis'
 * line is its other half axis. While only that axis' two ends are placed it previews the segment they name. A
 * selected ellipse shows a handle on each of its axis' ends, and one on each end of its other axis, whose drag
 * sets the third anchor.
 */

/** The colour the ellipse's border starts in, which its background is a shade of. */
const ELLIPSE_COLOR = '#f23645';

/** How many presses place one ellipse: one axis' two ends, then a point off that axis. */
const ELLIPSE_ANCHOR_COUNT = 3;

/** The ellipse's anchors: its axis' two ends, then the point that sets its other half axis. */
const AXIS_START_INDEX = 0;
const AXIS_END_INDEX = 1;
const OFF_AXIS_ANCHOR_INDEX = 2;

/** The ids the two handles on the ends of the ellipse's other axis are known by. */
const FIRST_SIDE_HANDLE_ID = 'sideFirst';
const SECOND_SIDE_HANDLE_ID = 'sideSecond';

export const ellipsePlugin: ChartToolPlugin<'ellipse'> = createOvalShapePlugin({
  id: 'ellipse',
  label: 'Ellipse',
  color: ELLIPSE_COLOR,
  pointCount: ELLIPSE_ANCHOR_COUNT,
  ovalOf: ellipseOvalOf,
  handlesFor: ellipseHandles,
  icon: {
    node: (
      <>
        <ellipse cx="13" cy="13" rx="9" ry="5.4" />
        <circle cx="4" cy="13" r="1.8" />
        <circle cx="22" cy="13" r="1.8" />
        <circle cx="13" cy="7.6" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

/** The ellipse in pane CSS px, once its two axis ends and its off-axis point are placed. */
function ellipseOvalOf(points: readonly PanePoint[]): Oval | null {
  if (points.length !== ELLIPSE_ANCHOR_COUNT) {
    return null;
  }
  return ellipseOf(points[AXIS_START_INDEX], points[AXIS_END_INDEX], points[OFF_AXIS_ANCHOR_INDEX]);
}

/** The ellipse's handles: one on each axis end, and one on each end of the other axis, which sets the third. */
function ellipseHandles(context: GeometricDrawingContext): GeometricHandle[] {
  // The axis' two ends take the anchor handles; the third anchor is the one the side handles below drag.
  const axisHandles = context.anchors.slice(AXIS_START_INDEX, OFF_AXIS_ANCHOR_INDEX).flatMap((anchor, index) => {
    const at = screenPointOf(context.host.geometry, anchor, 'timePrice');
    return at === null ? [] : [anchorDragHandle(`anchor${index + 1}`, index, at)];
  });
  const oval = ovalOfDrawing(context, ellipseOvalOf);
  if (oval === null) {
    return axisHandles;
  }
  const [firstSide, secondSide] = ellipseSidePoints(oval);
  return [
    ...axisHandles,
    anchorDragHandle(FIRST_SIDE_HANDLE_ID, OFF_AXIS_ANCHOR_INDEX, firstSide),
    anchorDragHandle(SECOND_SIDE_HANDLE_ID, OFF_AXIS_ANCHOR_INDEX, secondSide),
  ];
}
