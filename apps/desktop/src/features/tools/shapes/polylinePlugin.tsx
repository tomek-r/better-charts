import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { drawFillPolygon } from '../geometry/canvasDraw';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  createMultiPointPlugin,
  multiPointPoints,
  polylineHandles,
  polylineHitRegion,
  polylinePlacementPress,
  strokeOutline,
  type MultiPointDrawing,
} from './multiPointShape';
import { selectsShape, SHAPE_TOOLBAR_STYLE } from './polygonShapePlugin';
import { readShapeBackground, readShapeBorder, shapeStyles } from './shapeSettings';

/**
 * The polyline: a chain of points that takes a press for every point until the user ends it. It fills the area
 * its points name in its own colour at a fifth of its opacity, strokes the line joining each point to the next,
 * and closes that outline on a press near its first point or on a drag that brings the two ends together. While
 * it stands open no line joins its last point to its first, and a press selects it on the lines it draws and,
 * while its background is shown, inside the area they name.
 */

/** The colour a Polyline starts in, which its background is the same colour at a fifth of its opacity. */
const POLYLINE_COLOR = '#00bcd4';

/** The rules of a Polyline: its border and background, and the points one of its records holds. */
const POLYLINE_RULES: ChartDrawingRules = {
  inputs: [],
  styles: shapeStyles(POLYLINE_COLOR),
  points: multiPointPoints(),
};

export const polylinePlugin: ChartToolPlugin<'polyline'> = createMultiPointPlugin(
  {
    id: 'polyline',
    label: 'Polyline',
    icon: {
      node: <path d="M5 19L7 9L12 6L18 10L21 18Z" />,
      ...LINE_ICON_FRAME,
    },
    toolbarStyle: SHAPE_TOOLBAR_STYLE,
    rules: POLYLINE_RULES,
    placementPress: polylinePlacementPress,
    handlesFor: polylineHandles,
  },
  { paint: paintPolyline, hitTest: hitsPolyline },
);

/**
 * A Polyline painted: the area its points name under its background, then the lines joining each point to the
 * next. A placement still taking presses shows the lines it has placed and the one to the pointer, and no
 * background yet, so its area is filled only once the drawing is placed.
 */
function paintPolyline(target: ChartDrawingPaintTarget, { context, points }: MultiPointDrawing): void {
  if (!context.isPreview) {
    const background = readShapeBackground(context.settings);
    if (background.visible) {
      drawFillPolygon(target.context, points, background.color);
    }
  }
  strokeOutline(target.context, points, readShapeBorder(context.settings));
}

/** Whether a pane press selects a Polyline: on a line it draws always, inside its background while it is shown. */
function hitsPolyline(x: number, y: number, { context, points }: MultiPointDrawing): boolean {
  return selectsShape(polylineHitRegion(x, y, points), context.settings);
}
