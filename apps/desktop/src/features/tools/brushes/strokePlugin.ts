import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawingPointRule, ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import {
  isFiniteInteger,
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleColor } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import {
  screenPointOf,
  slotOrZeroOf,
  timePriceOf,
  translateAnchors,
  type GeometricAnchor,
} from '../geometry/anchorPoint';
import { FREEHAND_POINT_BOUND, FreehandStroke, MIN_FREEHAND_ANCHORS } from '../geometry/freehandStroke';
import { distanceToSegment, HIT_TOLERANCE_PX, type PanePoint } from '../geometry/lineGeometry';
import { fillColorDef, readFillStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  handleOf,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { strokeOutline } from '../shapes/multiPointShape';
import { SHAPE_RAIL_GROUP, shapeAnchorPoints } from '../shapes/polygonShapePlugin';
import { smoothStrokePoints } from './strokeSmoothing';

/**
 * What the Brush and the Highlighter share: the rail section they sit in, the rows a stroke is set with, the
 * one-path painter and the hit test that reads the width a stroke paints at, the marks a selected stroke shows,
 * and the factory that turns one ink into a tool on the freehand gesture. The two pens differ only in what their
 * rows offer and in what a stroke of theirs paints.
 */

/** The rail section the brush tools sit in: the group's first section, before its arrows and shapes. */
export const BRUSH_RAIL_GROUP = { ...SHAPE_RAIL_GROUP, section: 'Brushes' } as const;

/** The style id a stroke stores its colour under; the toolbar's line colour button edits it. */
export const STROKE_COLOR_STYLE_ID = 'strokeColor';

/** The input id a stroke stores its width under, since neither pen offers a dash to choose. */
export const STROKE_WIDTH_INPUT_ID = 'strokeWidth';

/**
 * The toolbar both pens declare: the colour row and the width input their stroke is set with, and none of the
 * line row buttons, since a pen's line is always solid.
 */
export const STROKE_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  strokeColorId: STROKE_COLOR_STYLE_ID,
  widthInputId: STROKE_WIDTH_INPUT_ID,
};

/** What every anchor of a stroke holds: a time and a price, so the pane places it anywhere on the chart. */
const STROKE_ANCHOR_KIND = 'timePrice';

/** Whether one mark of a selected stroke stands on the anchor it was drawn from or on the one it ends at. */
type StrokeMarkEnd = 'first' | 'last';

/** One mark of a selected stroke: the end it stands on, and the id its handle is drawn under. */
interface StrokeMark {
  readonly end: StrokeMarkEnd;
  readonly handleId: string;
}

/** The marks a selected stroke shows: one on its first anchor, then one on its last. */
const STROKE_MARKS: readonly StrokeMark[] = [
  { end: 'first', handleId: 'strokeStart' },
  { end: 'last', handleId: 'strokeEnd' },
];

/** The ink of one stroke: the colour it is painted in, and the width it is painted at in pane CSS px. */
export interface StrokeInk {
  readonly color: string;
  readonly width: number;
}

/** One stroke as its ink reads it: the smoothed pane points its anchors name, and the context they came from. */
export interface BrushDrawing {
  readonly context: GeometricDrawingContext;
  readonly points: readonly PanePoint[];
}

/** What one brush tool paints and hits: what its own ink makes of a drawing's pane points. */
export interface BrushInk {
  paint(target: ChartDrawingPaintTarget, drawing: BrushDrawing): void;
  hitTest(x: number, y: number, drawing: BrushDrawing): boolean;
}

/** What one brush tool declares: how it is named, the rows it carries and the toolbar buttons it offers. */
export interface BrushIdentity<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly inputs: ChartDrawingRules['inputs'];
  readonly styles: ChartDrawingRules['styles'];
  readonly toolbarStyle: NonNullable<ChartToolPlugin['toolbarStyle']>;
}

/** The colour row a stroke carries: the pen's own colour, with no width and no dash row beside it. */
export function strokeColorStyle(color: string): SettingStyleColor {
  return fillColorDef(STROKE_COLOR_STYLE_ID, 'Stroke', color);
}

/** The width row a stroke carries: the widths the pen offers, in pane CSS px, one of them the width it starts at. */
export function strokeWidthInput(width: number, widths: readonly number[]): SettingInputDefinition {
  return settingInput('int', STROKE_WIDTH_INPUT_ID, 'Width', width, {
    options: widths.map((option) => ({ value: option, title: `${option}px` })),
  });
}

/** The colour one stroke paints in, read from its colour row. */
export function readStrokeColor(settings: SettingValues): string {
  return readFillStyle(settings, STROKE_COLOR_STYLE_ID).color;
}

/** The width one stroke paints at, read from its width row; a width the row never offered falls back. */
export function readStrokeWidth(settings: SettingValues, fallbackWidth: number): number {
  const width = settings[STROKE_WIDTH_INPUT_ID];
  return isFiniteInteger(width) ? width : fallbackWidth;
}

/** The ink one stroke paints with: the colour its colour row holds and the width its width row holds. */
export function readStrokeInk(settings: SettingValues, fallbackWidth: number): StrokeInk {
  return { color: readStrokeColor(settings), width: readStrokeWidth(settings, fallbackWidth) };
}

/** A stroke's line as the shared line painters read it: always solid, in the pen's own colour and width. */
export function strokeLineStyle(ink: StrokeInk): LineDrawStyle {
  return { visible: true, color: ink.color, width: ink.width, style: 'solid' };
}

/**
 * One stroke painted as a single path with round joins and caps: a single path is what keeps a wide translucent
 * pen from darkening where the stroke crosses itself, and round caps keep the ends it stops at soft.
 */
export function paintStrokePath(ctx: CanvasRenderingContext2D, points: readonly PanePoint[], ink: StrokeInk): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  strokeOutline(ctx, points, strokeLineStyle(ink));
  ctx.restore();
}

/** Whether a press selects a stroke: near the line it paints, or anywhere inside the width that line is painted. */
export function hitsStroke(x: number, y: number, points: readonly PanePoint[], width: number): boolean {
  const reach = Math.max(HIT_TOLERANCE_PX, width / 2);
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (distanceToSegment(x, y, from.x, from.y, to.x, to.y) <= reach) {
      return true;
    }
  }
  return false;
}

/** The marks a selected stroke shows, in the order a drag offers them: its first anchor's, then its last one's. */
export function strokeEndHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const handles: GeometricHandle[] = [];
  for (const mark of STROKE_MARKS) {
    const handle = strokeMarkHandle(context, mark);
    if (handle !== null) {
      handles.push(handle);
    }
  }
  return handles;
}

/** One mark of a selected stroke, or null while the pane cannot place the anchor the mark stands on. */
function strokeMarkHandle(context: GeometricDrawingContext, mark: StrokeMark): GeometricHandle | null {
  const markIndex = mark.end === 'first' ? 0 : context.anchors.length - 1;
  const anchor = context.anchors[markIndex];
  if (anchor === undefined) {
    return null;
  }
  const at = screenPointOf(context.host.geometry, anchor, STROKE_ANCHOR_KIND);
  if (at === null) {
    return null;
  }
  return handleOf(mark.handleId, at, 'circle', (startAnchors, target, barSeries) =>
    translateStroke(startAnchors, markIndex, target, barSeries),
  );
}

/**
 * The whole stroke moved so that the anchor a mark stands on arrives where the pointer is: dragging a mark moves
 * the stroke's anchors by the one travel, exactly as dragging its body does.
 */
function translateStroke(
  anchors: readonly GeometricAnchor[],
  markIndex: number,
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  const anchor = anchors[markIndex];
  if (anchor === undefined) {
    return [...anchors];
  }
  const from = timePriceOf(anchor);
  const reached = timePriceOf(target);
  if (from === undefined || reached === undefined) {
    return [...anchors];
  }
  return translateAnchors(
    anchors,
    STROKE_ANCHOR_KIND,
    slotOrZeroOf(barSeries, reached.timeMs) - slotOrZeroOf(barSeries, from.timeMs),
    reached.price - from.price,
    barSeries,
  );
}

/** The points one stroke's record holds: the anchors a stroke keeps at the fewest, up to the most one holds. */
function strokePoints(): ChartDrawingPointRule {
  return { min: MIN_FREEHAND_ANCHORS, max: FREEHAND_POINT_BOUND, anchor: STROKE_ANCHOR_KIND, timeCoordinate: 'bar' };
}

/** One stroke as its ink reads it: the smoothed pane points its anchors name, with the context they came from. */
function brushDrawingOf(context: GeometricDrawingContext): BrushDrawing {
  return { context, points: smoothStrokePoints(shapeAnchorPoints(context)) };
}

/**
 * One brush tool: the rail section, the rows its own record declares and the tool class on the freehand gesture
 * the two pens share. The gesture places one stroke per press, move and release, and leaves the tool picked.
 */
export function createBrushPlugin<Id extends string>(identity: BrushIdentity<Id>, ink: BrushInk): ChartToolPlugin<Id> {
  const rules: ChartDrawingRules = { inputs: identity.inputs, styles: identity.styles, points: strokePoints() };
  const spec: GeometricToolSpec = {
    toolId: identity.id,
    pointCount: 1,
    anchorKind: STROKE_ANCHOR_KIND,
    rules,
    freehandPlacement: () => new FreehandStroke(),
    paint: (target, context) => ink.paint(target, brushDrawingOf(context)),
    hitTest: (x, y, context) => ink.hitTest(x, y, brushDrawingOf(context)),
    handlesFor: strokeEndHandles,
  };
  return {
    railGroup: BRUSH_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    id: identity.id,
    label: identity.label,
    icon: identity.icon,
    toolbarStyle: identity.toolbarStyle,
    inputs: rules.inputs,
    styles: rules.styles,
    points: rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}
