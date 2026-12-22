import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartToolPlugin } from '../chartToolPlugin';
import {
  screenPointOf,
  slotOrZeroOf,
  timePriceOf,
  translateAnchors,
  type GeometricAnchor,
} from '../geometry/anchorPoint';
import {
  anchorDragHandle,
  handleOf,
  type GeometricDrawingContext,
  type GeometricHandle,
} from '../geometry/pointDrawingTool';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { circleOf, type Oval } from './ovalGeometry';
import { createOvalShapePlugin } from './ovalShapePlugin';

/**
 * The circle: its two anchors are its centre and a point on its edge, and the distance between them is the
 * radius it is drawn and hit at, so it stays round on screen at any zoom. A selected circle shows a handle on
 * its edge, which sets the radius, and one on its centre, which moves the whole circle.
 */

/** The colour the circle's border starts in, which its background is a shade of. */
const CIRCLE_COLOR = '#ff9800';

/** How many presses place one circle: its centre, then a point on its edge. */
const CIRCLE_ANCHOR_COUNT = 2;

/** The circle's anchors: its centre, then the point on its edge. */
const CENTRE_ANCHOR_INDEX = 0;
const EDGE_ANCHOR_INDEX = 1;

/** The ids the circle's two handles are known by, which is how a hovered one is told from the other. */
const CENTRE_HANDLE_ID = 'centre';
const EDGE_HANDLE_ID = 'edge';

export const circlePlugin: ChartToolPlugin<'circle'> = createOvalShapePlugin({
  id: 'circle',
  label: 'Circle',
  color: CIRCLE_COLOR,
  pointCount: CIRCLE_ANCHOR_COUNT,
  ovalOf: circleOvalOf,
  handlesFor: circleHandles,
  icon: {
    node: (
      <>
        <circle cx="13" cy="13" r="8.4" />
        <circle cx="13" cy="13" r="1.8" />
        <circle cx="21.4" cy="13" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

/** The circle in pane CSS px, once its centre and its edge point are placed. */
function circleOvalOf(points: readonly PanePoint[]): Oval | null {
  if (points.length !== CIRCLE_ANCHOR_COUNT) {
    return null;
  }
  return circleOf(points[CENTRE_ANCHOR_INDEX], points[EDGE_ANCHOR_INDEX]);
}

/** The circle's handles: its edge point, which sets the radius, and its centre, which moves the whole circle. */
function circleHandles(context: GeometricDrawingContext): GeometricHandle[] {
  return context.anchors.flatMap((anchor, index) => {
    const at = screenPointOf(context.host.geometry, anchor, 'timePrice');
    if (at === null) {
      return [];
    }
    if (index === CENTRE_ANCHOR_INDEX) {
      return [handleOf(CENTRE_HANDLE_ID, at, 'circle', dragCircle)];
    }
    return [anchorDragHandle(EDGE_HANDLE_ID, index, at)];
  });
}

/**
 * The drag of the circle's centre: its centre and its edge point move by the bars and the price the pointer
 * travelled, so the circle keeps its radius and follows the pointer.
 */
function dragCircle(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  const centre = timePriceOf(startAnchors[CENTRE_ANCHOR_INDEX]);
  const pointer = timePriceOf(target);
  if (centre === undefined || pointer === undefined) {
    return [...startAnchors];
  }
  return translateAnchors(
    startAnchors,
    'timePrice',
    slotOrZeroOf(barSeries, pointer.timeMs) - slotOrZeroOf(barSeries, centre.timeMs),
    pointer.price - centre.price,
    barSeries,
  );
}
