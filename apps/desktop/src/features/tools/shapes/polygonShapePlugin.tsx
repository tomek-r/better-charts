import type { ChartDrawingPointRule, ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ToolShortcut } from '../../../shared/ui/keyboard/shortcutKeys';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import { pointInPolygon, type PanePoint } from '../geometry/lineGeometry';
import {
  anchorDragHandle,
  paintTwoAnchorPreview,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { isOnPolygonOutline, polygonEdges } from './shapeGeometry';
import {
  readShapeBackground,
  readShapeBorder,
  shapeStyles,
  SHAPE_BACKGROUND_STYLE_ID,
  SHAPE_BORDER_STYLE_ID,
  type ShapeBackgroundStart,
} from './shapeSettings';

/**
 * The shape tools. The rectangle, the rotated rectangle and the triangle name a polygon, the circle and the
 * ellipse name a round outline, and every one of them differs only in the outline its anchors name and in the
 * extras it adds around it, so the rail group, the toolbar buttons, the border, the background, the placement
 * preview and the plugin assembly are this one module. A shape fills the outline its anchors name and strokes
 * it over the fill; a press selects it on the outline always and inside it while its background is shown. A
 * shape still missing an anchor previews the segment its first two anchors name, so the direction the finished
 * shape will take shows while its third anchor is placed.
 */

/** The rail every shape sits under: its own group, one section for the shapes. */
export const SHAPE_RAIL_GROUP = { id: 'shapes', label: 'Brushes, arrows and shapes', section: 'Shapes' } as const;

/** The toolbar buttons every shape offers: the border's colour, width and dash, and the background. */
export const SHAPE_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  lineStyleId: SHAPE_BORDER_STYLE_ID,
  fillColorId: SHAPE_BACKGROUND_STYLE_ID,
};

/** What every shape tool declares, whatever outline its anchors name. */
export interface ShapePluginIdentity<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** The colour the shape's border starts in, and the colour its background is a shade of. */
  readonly color: string;
  /** How many presses place one drawing of the shape. */
  readonly pointCount: number;
  /** How many anchors one drawing stores, which its last press may add to; omitted stores one anchor per press. */
  readonly anchorCount?: number;
  /** Whether the shape's background starts shown or hidden; omitted starts it shown. */
  readonly background?: ShapeBackgroundStart;
  /** The shape's own Inputs, after the ones every shape shares. */
  readonly inputs?: readonly SettingInputDefinition[];
  /** The shape's own Style rows, after the border and the background every shape carries. */
  readonly styles?: readonly SettingStyleDefinition[];
  /** The toolbar buttons the shape offers; omitted edits the border and the background. */
  readonly toolbarStyle?: NonNullable<ChartToolPlugin['toolbarStyle']>;
  /** The shape's keyboard binding; omitted binds no shortcut. */
  readonly shortcut?: ToolShortcut;
}

/** What one shape draws, how it answers a press and which handles it offers: the part its own geometry owns. */
export interface ShapeGeometry {
  paint(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void;
  hitTest(x: number, y: number, context: GeometricDrawingContext): boolean;
  readonly handlesFor: (context: GeometricDrawingContext) => GeometricHandle[];
  /** The anchors a shape holds once its last press is released; omitted commits the pressed ones as they are. */
  readonly completeAnchors?: NonNullable<GeometricToolSpec['completeAnchors']>;
}

/** One shape plugin: the rail, cursor, toolbar and rules every shape shares around its own geometry. */
export function createShapePlugin<Id extends string>(
  identity: ShapePluginIdentity<Id>,
  geometry: ShapeGeometry,
): ChartToolPlugin<Id> {
  const rules = shapeRules(identity);
  const spec: GeometricToolSpec = {
    toolId: identity.id,
    pointCount: identity.pointCount,
    anchorKind: 'timePrice',
    rules,
    paint: geometry.paint,
    hitTest: geometry.hitTest,
    completeAnchors: geometry.completeAnchors,
    handlesFor: geometry.handlesFor,
  };
  return {
    id: identity.id,
    label: identity.label,
    icon: identity.icon,
    railGroup: SHAPE_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    shortcut: identity.shortcut,
    toolbarStyle: identity.toolbarStyle ?? SHAPE_TOOLBAR_STYLE,
    inputs: rules.inputs,
    styles: rules.styles,
    points: rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The rules every shape carries: its Inputs, its border and background, and the anchors its drawings hold. */
function shapeRules(identity: ShapePluginIdentity<string>): ChartDrawingRules {
  return {
    inputs: identity.inputs ?? [],
    styles: [...shapeStyles(identity.color, identity.background), ...(identity.styles ?? [])],
    points: shapePoints(identity.anchorCount ?? identity.pointCount),
  };
}

/** The outline a shape's anchors name in pane CSS px: empty while they name no closed shape yet. */
export type ShapeCornersOf = (points: readonly PanePoint[]) => readonly PanePoint[];

/** How a shape paints the polygon its anchors name. */
export type ShapePolygonPaint = (
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  corners: readonly PanePoint[],
) => void;

/** How a shape decides that a pane point selects it, given the corners its outline names. */
export type ShapePolygonHitTest = (
  x: number,
  y: number,
  context: GeometricDrawingContext,
  corners: readonly PanePoint[],
) => boolean;

/** What one polygon shape tool declares: its identity, its presses and the polygon those presses name. */
export interface PolygonShapePluginOptions<Id extends string> extends ShapePluginIdentity<Id> {
  readonly cornersOf: ShapeCornersOf;
  /** How the shape paints the polygon its anchors name; omitted fills it and strokes its outline. */
  readonly paintPolygon?: ShapePolygonPaint;
  /** Whether a pane point selects the shape; omitted hits the outline and the inside behind a shown background. */
  readonly hitTest?: ShapePolygonHitTest;
  /** The handles a selected drawing offers; omitted puts one handle on each anchor. */
  readonly handlesFor?: (context: GeometricDrawingContext) => GeometricHandle[];
}

/** One polygon shape plugin: the shared shape assembly around the polygon its anchors name. */
export function createPolygonShapePlugin<Id extends string>(
  options: PolygonShapePluginOptions<Id>,
): ChartToolPlugin<Id> {
  const { cornersOf } = options;
  const paintPolygon = options.paintPolygon ?? paintFilledPolygon;
  const hitsShape = options.hitTest ?? hitsPolygon;
  return createShapePlugin(options, {
    paint: (target, context) => {
      const corners = shapeOutline(context, cornersOf);
      if (corners.length === 0) {
        paintTwoAnchorPreview(target, context, readShapeBorder(context.settings));
        return;
      }
      paintPolygon(target, context, corners);
    },
    hitTest: (x, y, context) => {
      const corners = shapeOutline(context, cornersOf);
      return corners.length > 0 && hitsShape(x, y, context, corners);
    },
    handlesFor: options.handlesFor ?? anchorHandles,
  });
}

/** The anchors one drawing of a shape holds: as many as it stores, each a time and a price on a bar slot. */
function shapePoints(anchorCount: number): ChartDrawingPointRule {
  return { min: anchorCount, max: anchorCount, anchor: 'timePrice', timeCoordinate: 'bar' };
}

/** The anchors of one drawing in pane CSS px; empty while any anchor names no point. */
export function shapeAnchorPoints(context: GeometricDrawingContext): readonly PanePoint[] {
  const points: PanePoint[] = [];
  for (const anchor of context.anchors) {
    const point = screenPointOf(context.host.geometry, anchor, 'timePrice');
    if (point === null) {
      return [];
    }
    points.push(point);
  }
  return points;
}

/** The shape's outline in pane CSS px; empty while an anchor names no point or the anchors name no shape yet. */
export function shapeOutline(context: GeometricDrawingContext, cornersOf: ShapeCornersOf): readonly PanePoint[] {
  return cornersOf(shapeAnchorPoints(context));
}

/** Where a pane point sits against a shape: on its outline, inside the area it closes, or nowhere near it. */
export type ShapeHitRegion = 'outline' | 'inside' | null;

/**
 * Whether a pane point selects the shape it landed on: a shape's outline always selects it, its inside only
 * while the shape's background is shown, and nowhere near it never does.
 */
export function selectsShape(region: ShapeHitRegion, settings: SettingValues): boolean {
  if (region === null) {
    return false;
  }
  return region === 'outline' || readShapeBackground(settings).visible;
}

/** Whether a pane point selects the polygon: on its outline always, inside it while its background is shown. */
function hitsPolygon(x: number, y: number, context: GeometricDrawingContext, corners: readonly PanePoint[]): boolean {
  return selectsShape(polygonHitRegion(x, y, corners), context.settings);
}

/** Where a pane point sits against the polygon its corners name. */
function polygonHitRegion(x: number, y: number, corners: readonly PanePoint[]): ShapeHitRegion {
  if (isOnPolygonOutline(x, y, corners)) {
    return 'outline';
  }
  return pointInPolygon(x, y, corners) ? 'inside' : null;
}

/** The polygon filled in the shape's background, then its outline stroked over the fill in its border. */
function paintFilledPolygon(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  corners: readonly PanePoint[],
): void {
  const background = readShapeBackground(context.settings);
  if (background.visible) {
    drawFillPolygon(target.context, corners, background.color);
  }
  const border = readShapeBorder(context.settings);
  for (const edge of polygonEdges(corners)) {
    drawStyledSegment(target.context, edge.x1, edge.y1, edge.x2, edge.y2, border);
  }
}

/** One handle on each anchor of a selected shape, whose drag moves that anchor alone. */
export function anchorHandles(context: GeometricDrawingContext): GeometricHandle[] {
  return context.anchors.flatMap((anchor, index) => {
    const at = screenPointOf(context.host.geometry, anchor, 'timePrice');
    return at === null ? [] : [anchorDragHandle(`anchor${index + 1}`, index, at)];
  });
}
