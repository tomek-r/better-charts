import {
  settingInput,
  type SettingInputBool,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ToolShortcut } from '../../../shared/ui/keyboard/shortcutKeys';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import { paintDrawingText } from '../geometry/drawingText';
import { nearSegment, pointInPolygon, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, textSettingsInputs } from '../geometry/lineSettingsSchemas';
import { handleOf, type GeometricDrawingContext, type GeometricHandle } from '../geometry/pointDrawingTool';
import {
  EXTEND_LEFT_INPUT_ID,
  EXTEND_RIGHT_INPUT_ID,
  LINE_ICON_FRAME,
  readSwitch,
  TEXT_COLOR_INPUT_ID,
  TEXT_INPUT_ID,
} from '../lines/lineSettings';
import { createPolygonShapePlugin, shapeOutline } from './polygonShapePlugin';
import { rectangleCorners } from './shapeGeometry';
import {
  readShapeBackground,
  readShapeBorder,
  SHAPE_BACKGROUND_STYLE_ID,
  SHAPE_BORDER_STYLE_ID,
} from './shapeSettings';

/**
 * The rectangle: two diagonal corners name an upright box whose background fills it and whose border strokes
 * it, with a middle line across its middle and a label along that line. Its Extend switches take the fill and
 * the horizontal borders out to the pane edges, where the vertical border on that side is dropped. A press
 * selects the rectangle on a border it really paints, on its middle line while that line is shown, or inside
 * the box it fills while its background is shown, so the part an Extend switch reaches out to the pane edge
 * is selectable too. A selected rectangle shows eight handles: its four corners, whose drags move a time and a
 * price, and the middle of each side, whose drags move the one axis that side names.
 */

/** The colour the rectangle's border starts in, which its background is a shade of. */
const RECTANGLE_COLOR = '#9c27b0';

/** The style id of the middle line across the rectangle, at mid height. */
const MIDDLE_LINE_STYLE_ID = 'middleLine';

/** The width the middle line starts at, in CSS px: one pixel, thinner than the border around it. */
const MIDDLE_LINE_WIDTH = 1;

/** The two Extend switches, off until the drawing turns one on. */
const EXTEND_LEFT_INPUT: SettingInputBool = settingInput('bool', EXTEND_LEFT_INPUT_ID, 'Extend left', false);
const EXTEND_RIGHT_INPUT: SettingInputBool = settingInput('bool', EXTEND_RIGHT_INPUT_ID, 'Extend right', false);

/** The middle line's row: hidden until asked for, dashed, in the rectangle's own colour. */
const MIDDLE_LINE_STYLE = lineStyleDef(MIDDLE_LINE_STYLE_ID, 'Middle line', {
  visible: false,
  color: RECTANGLE_COLOR,
  width: MIDDLE_LINE_WIDTH,
  style: 'dashed',
});

/** The toolbar buttons the rectangle offers: the border, the background and the label along its middle. */
const RECTANGLE_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  lineStyleId: SHAPE_BORDER_STYLE_ID,
  fillColorId: SHAPE_BACKGROUND_STYLE_ID,
  textColorId: TEXT_COLOR_INPUT_ID,
  textInputId: TEXT_INPUT_ID,
};

/** The rectangle's keyboard binding: R held with Alt and Shift, since R with Alt alone resets the chart's view. */
const RECTANGLE_SHORTCUT: ToolShortcut = { code: 'KeyR', key: 'R', shift: true };

export const rectanglePlugin: ChartToolPlugin<'rectangle'> = createPolygonShapePlugin({
  id: 'rectangle',
  label: 'Rectangle',
  color: RECTANGLE_COLOR,
  pointCount: 2,
  cornersOf: rectangleCornersOf,
  icon: {
    node: (
      <>
        <rect x="5.5" y="7" width="15" height="12" />
        <circle cx="5.5" cy="7" r="1.8" />
        <circle cx="20.5" cy="19" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  inputs: rectangleInputs(),
  styles: [MIDDLE_LINE_STYLE],
  toolbarStyle: RECTANGLE_TOOLBAR_STYLE,
  shortcut: RECTANGLE_SHORTCUT,
  paintPolygon: paintRectangle,
  hitTest: hitsRectangle,
  handlesFor: (context) => rectangleHandles(shapeOutline(context, rectangleCornersOf)),
});

/** The Inputs of the rectangle: its two Extend switches, then the label it writes along its middle. */
function rectangleInputs(): SettingInputDefinition[] {
  return [EXTEND_LEFT_INPUT, EXTEND_RIGHT_INPUT, ...textSettingsInputs({ color: RECTANGLE_COLOR })];
}

/** The rectangle's four corners in pane CSS px, once both diagonal corners are placed. */
function rectangleCornersOf(points: readonly PanePoint[]): readonly PanePoint[] {
  return points.length === 2 ? rectangleCorners(points[0], points[1]) : [];
}

/** The rectangle's own sides, and the horizontal reach its Extend switches paint out to the pane edges. */
interface RectangleBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly paintLeft: number;
  readonly paintRight: number;
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** The box the rectangle's corners name, reached out to the pane edge each Extend switch names. */
function rectangleBoxOf(corners: readonly PanePoint[], settings: SettingValues, pane: PaneSize): RectangleBox {
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const extendLeft = readSwitch(settings, EXTEND_LEFT_INPUT_ID);
  const extendRight = readSwitch(settings, EXTEND_RIGHT_INPUT_ID);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  return {
    left,
    right,
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    paintLeft: extendLeft ? 0 : left,
    paintRight: extendRight ? pane.width : right,
    extendLeft,
    extendRight,
  };
}

/** The rectangle on the pane: its background, its border, its middle line and its label, in that order. */
function paintRectangle(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  corners: readonly PanePoint[],
): void {
  const box = rectangleBoxOf(corners, context.settings, context.host.geometry.viewport().chartRect);
  paintRectangleBackground(target, context, box);
  paintRectangleBorder(target, context, box);
  paintRectangleMiddleLine(target, context, box);
  paintDrawingText(context, target, middleSegmentOf(box));
}

/** The rectangle's background, from its top to its bottom, over the reach its Extend switches paint. */
function paintRectangleBackground(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  box: RectangleBox,
): void {
  const background = readShapeBackground(context.settings);
  if (!background.visible) {
    return;
  }
  drawFillPolygon(target.context, paintedCornersOf(box), background.color);
}

/** The four corners of the box the rectangle fills: its own sides, reached out to each Extend switch's edge. */
function paintedCornersOf(box: RectangleBox): PanePoint[] {
  return [
    { x: box.paintLeft, y: box.top },
    { x: box.paintRight, y: box.top },
    { x: box.paintRight, y: box.bottom },
    { x: box.paintLeft, y: box.bottom },
  ];
}

/** The rectangle's border: both horizontal sides over the extended reach, a vertical side only where it stands. */
function paintRectangleBorder(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  box: RectangleBox,
): void {
  const border = readShapeBorder(context.settings);
  for (const edge of rectangleBorderEdges(box)) {
    drawStyledSegment(target.context, edge.x1, edge.y1, edge.x2, edge.y2, border);
  }
}

/** The sides the rectangle strokes: a side an Extend switch reaches past drops the vertical border on it. */
function rectangleBorderEdges(box: RectangleBox): PaneSegment[] {
  const edges: PaneSegment[] = [
    { x1: box.paintLeft, y1: box.top, x2: box.paintRight, y2: box.top },
    { x1: box.paintLeft, y1: box.bottom, x2: box.paintRight, y2: box.bottom },
  ];
  if (!box.extendLeft) {
    edges.push({ x1: box.left, y1: box.top, x2: box.left, y2: box.bottom });
  }
  if (!box.extendRight) {
    edges.push({ x1: box.right, y1: box.top, x2: box.right, y2: box.bottom });
  }
  return edges;
}

/** The rectangle's middle line across its own width, in the row its Style tab offers. */
function paintRectangleMiddleLine(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  box: RectangleBox,
): void {
  const middle = middleSegmentOf(box);
  const style = readLineStyle(context.settings, MIDDLE_LINE_STYLE_ID);
  drawStyledSegment(target.context, middle.x1, middle.y1, middle.x2, middle.y2, style);
}

/** The horizontal segment halfway up the rectangle, which its middle line and its label both run along. */
function middleSegmentOf({ left, right, top, bottom }: RectangleBox): PaneSegment {
  const middleY = (top + bottom) / 2;
  return { x1: left, y1: middleY, x2: right, y2: middleY };
}

/**
 * Whether a pane point selects the rectangle: on a border it paints, on its middle line while that line is
 * shown, or inside the box it fills while its background is shown. A border an Extend switch drops is no
 * border of the rectangle, so the point over it selects the rectangle only through its background.
 */
function hitsRectangle(x: number, y: number, context: GeometricDrawingContext, corners: readonly PanePoint[]): boolean {
  const box = rectangleBoxOf(corners, context.settings, context.host.geometry.viewport().chartRect);
  if (rectangleBorderEdges(box).some((edge) => nearSegment(x, y, edge))) {
    return true;
  }
  const middleLine = readLineStyle(context.settings, MIDDLE_LINE_STYLE_ID);
  if (middleLine.visible && nearSegment(x, y, middleSegmentOf(box))) {
    return true;
  }
  return readShapeBackground(context.settings).visible && pointInPolygon(x, y, paintedCornersOf(box));
}

/** The eight handles of a selected rectangle: its four corners, then the middle of each of its four sides. */
function rectangleHandles(corners: readonly PanePoint[]): GeometricHandle[] {
  if (corners.length === 0) {
    return [];
  }
  const [first, second, third, fourth] = corners;
  return [
    handleOf('cornerA', first, 'circle', cornerDrag(0, 0)),
    handleOf('cornerB', second, 'circle', cornerDrag(1, 0)),
    handleOf('cornerC', third, 'circle', cornerDrag(1, 1)),
    handleOf('cornerD', fourth, 'circle', cornerDrag(0, 1)),
    handleOf('sideAB', midpointOf(first, second), 'square', priceDrag(0)),
    handleOf('sideBC', midpointOf(second, third), 'square', timeDrag(1)),
    handleOf('sideCD', midpointOf(third, fourth), 'square', priceDrag(1)),
    handleOf('sideDA', midpointOf(fourth, first), 'square', timeDrag(0)),
  ];
}

/** The point halfway between two pane points. */
function midpointOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/** The anchors a corner drag leaves behind: one anchor's time and one anchor's price, both moved. */
function cornerDrag(timeIndex: number, priceIndex: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) =>
    draggedAnchors(startAnchors, target, (anchors, pointer) =>
      anchors.map((anchor, index) => {
        const timed = index === timeIndex ? anchorAtTime(anchor, pointer.timeMs) : anchor;
        return index === priceIndex ? anchorAtPrice(timed, pointer.price) : timed;
      }),
    );
}

/** The anchors a side middle drag leaves behind: only the time of the anchor that side stands on moves. */
function timeDrag(timeIndex: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) =>
    draggedAnchors(startAnchors, target, (anchors, pointer) =>
      anchors.map((anchor, index) => (index === timeIndex ? anchorAtTime(anchor, pointer.timeMs) : anchor)),
    );
}

/** The anchors a top or bottom middle drag leaves behind: only the price of the anchor that side stands on moves. */
function priceDrag(priceIndex: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) =>
    draggedAnchors(startAnchors, target, (anchors, pointer) =>
      anchors.map((anchor, index) => (index === priceIndex ? anchorAtPrice(anchor, pointer.price) : anchor)),
    );
}

/**
 * The anchors a handle drag leaves behind, from the pointer's own time and price; a pointer that carries no
 * pair leaves every anchor where it was.
 */
function draggedAnchors(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  moved: (anchors: readonly GeometricAnchor[], pointer: TimePriceAnchor) => readonly GeometricAnchor[],
): GeometricAnchor[] {
  const pointer = timePriceOf(target);
  return pointer === undefined ? [...startAnchors] : [...moved(startAnchors, pointer)];
}

/** The anchor with its time replaced, keeping the price it holds. */
function anchorAtTime(anchor: GeometricAnchor, timeMs: number): GeometricAnchor {
  return 'price' in anchor ? { timeMs, price: anchor.price } : { timeMs };
}

/** The anchor with its price replaced, keeping the time it holds. */
function anchorAtPrice(anchor: GeometricAnchor, price: number): GeometricAnchor {
  return 'timeMs' in anchor ? { timeMs: anchor.timeMs, price } : { price };
}
