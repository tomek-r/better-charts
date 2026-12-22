import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { applyLineStyle } from '../geometry/canvasDraw';
import { paintDrawingText } from '../geometry/drawingText';
import type { PanePoint, PaneSegment } from '../geometry/lineGeometry';
import { textSettingsInputs, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  paintTwoAnchorPreview,
  type GeometricDrawingContext,
  type GeometricHandle,
} from '../geometry/pointDrawingTool';
import { ovalHit, type Oval } from './ovalGeometry';
import {
  anchorHandles,
  createShapePlugin,
  shapeAnchorPoints,
  SHAPE_TOOLBAR_STYLE,
  type ShapePluginIdentity,
} from './polygonShapePlugin';
import { readShapeBackground, readShapeBorder } from './shapeSettings';

/**
 * The round shape tools: the circle and the ellipse name an oval rather than a polygon, so the fill, the
 * outline, the text inside it, the hit test and the placement preview are this one factory. A round shape
 * fills the oval its anchors name, strokes its outline over the fill in its border and writes its text along
 * a horizontal line through the centre as wide as the oval; a press selects it on the outline always and
 * inside it while its background is shown.
 */

/** A whole turn in radians: both the fill and the outline of an oval trace one closed turn of its ellipse. */
const FULL_TURN_RADIANS = Math.PI * 2;

/** The toolbar buttons a round shape offers: its border, its background, and the text its Inputs set. */
const OVAL_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  ...SHAPE_TOOLBAR_STYLE,
  textColorId: 'textColor',
  textInputId: 'text',
};

/** How a round shape reads its anchors as the oval they name in pane CSS px: null while they name none yet. */
export type OvalOf = (points: readonly PanePoint[]) => Oval | null;

/** What one round shape tool declares: its identity, its presses and the oval those presses name. */
export interface OvalShapePluginOptions<Id extends string> extends ShapePluginIdentity<Id> {
  readonly ovalOf: OvalOf;
  /** The handles a selected drawing offers; omitted puts one handle on each anchor. */
  readonly handlesFor?: (context: GeometricDrawingContext) => GeometricHandle[];
}

/** One round shape plugin: the oval its anchors name, painted, hit-tested and edited by the shared rules. */
export function createOvalShapePlugin<Id extends string>(options: OvalShapePluginOptions<Id>): ChartToolPlugin<Id> {
  const identity: ShapePluginIdentity<Id> = {
    id: options.id,
    label: options.label,
    icon: options.icon,
    color: options.color,
    pointCount: options.pointCount,
    inputs: textSettingsInputs(),
    toolbarStyle: OVAL_TOOLBAR_STYLE,
  };
  return createShapePlugin(identity, {
    paint: (target, context) => {
      const oval = ovalOfDrawing(context, options.ovalOf);
      if (oval === null) {
        paintTwoAnchorPreview(target, context, readShapeBorder(context.settings));
        return;
      }
      paintOval(target, context, oval);
    },
    hitTest: (x, y, context) => {
      const oval = ovalOfDrawing(context, options.ovalOf);
      return oval !== null && hitsOval(x, y, oval, context);
    },
    handlesFor: options.handlesFor ?? anchorHandles,
  });
}

/** The oval one drawing's anchors name in pane CSS px, or null while they name none yet. */
export function ovalOfDrawing(context: GeometricDrawingContext, ovalOf: OvalOf): Oval | null {
  return ovalOf(shapeAnchorPoints(context));
}

/** Whether a pane point selects a round shape: its outline always, its inside while the background is shown. */
function hitsOval(x: number, y: number, oval: Oval, context: GeometricDrawingContext): boolean {
  const hit = ovalHit(x, y, oval);
  if (hit === 'outline') {
    return true;
  }
  return hit === 'inside' && readShapeBackground(context.settings).visible;
}

/** One round shape: its background filled, its border stroked over the fill, then the text it carries. */
function paintOval(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, oval: Oval): void {
  const background = readShapeBackground(context.settings);
  if (background.visible) {
    fillOval(target.context, oval, background.color);
  }
  const border = readShapeBorder(context.settings);
  if (border.visible) {
    strokeOval(target.context, oval, border);
  }
  paintDrawingText(context, target, ovalTextLine(oval));
}

/** The oval filled in one colour, as the ellipse its radii and rotation name. */
function fillOval(ctx: CanvasRenderingContext2D, oval: Oval, color: string): void {
  ctx.save();
  ctx.beginPath();
  traceOval(ctx, oval);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** The oval's outline in its stored border style, so its dash is the one a polygon's border is stroked with. */
function strokeOval(ctx: CanvasRenderingContext2D, oval: Oval, border: LineDrawStyle): void {
  ctx.save();
  applyLineStyle(ctx, border);
  ctx.beginPath();
  traceOval(ctx, oval);
  ctx.stroke();
  ctx.restore();
}

/** The oval's own path on the context, ready to be filled or stroked: one whole turn of its ellipse. */
function traceOval(ctx: CanvasRenderingContext2D, oval: Oval): void {
  ctx.ellipse(oval.x, oval.y, oval.radiusX, oval.radiusY, oval.rotation, 0, FULL_TURN_RADIANS);
}

/** The horizontal line a round shape's text reads along: through its centre, as wide as the oval reaches. */
function ovalTextLine(oval: Oval): PaneSegment {
  const halfWidth = Math.hypot(oval.radiusX * Math.cos(oval.rotation), oval.radiusY * Math.sin(oval.rotation));
  return { x1: oval.x - halfWidth, y1: oval.y, x2: oval.x + halfWidth, y2: oval.y };
}
