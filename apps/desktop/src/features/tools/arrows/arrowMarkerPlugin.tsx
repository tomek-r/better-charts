import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf } from '../geometry/anchorPoint';
import { drawAngledLineText, drawFillPolygon } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import { fillColorDef, readFillStyle, textLookInputs } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import {
  LINE_ICON_FRAME,
  linePoints,
  readLineText,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextItalic,
  TEXT_COLOR_INPUT_ID,
  TEXT_INPUT_ID,
} from '../lines/lineSettings';
import { anchorHandles, SHAPE_RAIL_GROUP } from '../shapes/polygonShapePlugin';
import {
  markerHits,
  markerShapeOf,
  markerTextAt,
  type ArrowMarkerShape,
  type ArrowTextPlacement,
} from './arrowGeometry';

/**
 * The arrow marker: two presses name its tail and its tip, and the arrow between them is filled and stroked in
 * the drawing's own colour, its label standing beside the tail. This module also holds what the arrow drawings
 * that stand as a point drawing have in common — the rail section they sit in, the one colour row they carry,
 * the text rows and the text painter — because the marker and the two marks differ only in the body they draw
 * and in where their text stands.
 */

/** The rail section the arrow tools sit in: the shapes group's first section, before its shapes. */
export const ARROW_RAIL_GROUP = { ...SHAPE_RAIL_GROUP, section: 'Arrows' } as const;

/** The style id every arrow drawing stores its arrow's colour under; the toolbar's colour button edits it. */
export const ARROW_COLOR_STYLE_ID = 'arrowColor';

/** The toolbar buttons every arrow drawing offers: the arrow's colour and its text. */
const ARROW_TOOLBAR_STYLE: NonNullable<ChartToolPlugin['toolbarStyle']> = {
  fillColorId: ARROW_COLOR_STYLE_ID,
  textColorId: TEXT_COLOR_INPUT_ID,
  textInputId: TEXT_INPUT_ID,
};

/** The colour the arrow marker starts in, and the colour of its text. */
const MARKER_COLOR = '#2962ff';

/** The size the arrow marker's text starts at, in pane CSS px, written bold. */
const MARKER_TEXT_SIZE = 16;

/** How an arrow drawing's text starts beside the colour it shares with its arrow. */
export interface ArrowTextStart {
  readonly fontSize: number;
  readonly bold: boolean;
}

/** What one arrow drawing that stands as a point drawing declares the same way. */
export interface ArrowDrawingIdentity<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** The colour the arrow starts in, which its text starts in too. */
  readonly color: string;
  /** How many presses place one drawing of the arrow. */
  readonly pointCount: number;
  readonly text: ArrowTextStart;
}

/** How one arrow drawing paints its body and answers a press, which is the part its own geometry owns. */
export interface ArrowDrawingGeometry {
  paint(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void;
  hitTest(x: number, y: number, context: GeometricDrawingContext): boolean;
}

/**
 * One arrow drawing assembled: the rail section, the toolbar, the rows and the tool class every one shares.
 * The rows are the five that say what the text is and how it looks, with no alignment row, because the
 * drawing's own geometry places its text.
 */
export function createArrowDrawingPlugin<Id extends string>(
  identity: ArrowDrawingIdentity<Id>,
  geometry: ArrowDrawingGeometry,
): ChartToolPlugin<Id> {
  const rules: ChartDrawingRules = {
    inputs: textLookInputs({
      color: identity.color,
      fontSize: identity.text.fontSize,
      bold: identity.text.bold,
    }),
    styles: [arrowColorStyle(identity.color)],
    points: linePoints(identity.pointCount, 'timePrice'),
  };
  const spec: GeometricToolSpec = {
    toolId: identity.id,
    pointCount: identity.pointCount,
    anchorKind: 'timePrice',
    rules,
    paint: geometry.paint,
    hitTest: geometry.hitTest,
    handlesFor: anchorHandles,
  };
  return {
    id: identity.id,
    label: identity.label,
    icon: identity.icon,
    railGroup: ARROW_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: ARROW_TOOLBAR_STYLE,
    inputs: rules.inputs,
    styles: rules.styles,
    points: rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The colour an arrow drawing paints its arrow in, read from its settings. */
export function readArrowColor(settings: SettingValues): string {
  return readFillStyle(settings, ARROW_COLOR_STYLE_ID).color;
}

/**
 * The text an arrow drawing carries, written where its geometry places it: the shared text painter draws it
 * from the point the geometry names, in the alignment that keeps it clear of the arrow, and reports the box a
 * press opens the editor at — the `+ Add text` cue while a selected drawing has none. While the editor is open
 * the editor draws the text itself, so the drawing paints none and reports no box.
 */
export function paintArrowText(
  context: GeometricDrawingContext,
  target: ChartDrawingPaintTarget,
  at: ArrowTextPlacement,
): void {
  if (context.editingText === true) {
    context.setTextHitBox?.(undefined);
    return;
  }
  const { hitBox } = drawAngledLineText(target.context, at.x, at.y, at.x, at.y, readLineText(context.settings), {
    color: readTextColor(context.settings),
    fontSize: readTextFontSize(context.settings),
    bold: readTextBold(context.settings),
    italic: readTextItalic(context.settings),
    vAlign: at.vAlign,
    hAlign: at.hAlign,
    orientation: 'upright',
    selected: context.selected,
  });
  context.setTextHitBox?.(hitBox);
}

export const arrowMarkerPlugin: ChartToolPlugin<'arrowMarker'> = createArrowDrawingPlugin(
  {
    id: 'arrowMarker',
    label: 'Arrow marker',
    icon: {
      node: (
        <>
          <path d="M6.5 19.5 19.5 6.5" />
          <path d="M13.2 6.5h6.3v6.3" />
        </>
      ),
      ...LINE_ICON_FRAME,
    },
    color: MARKER_COLOR,
    pointCount: 2,
    text: { fontSize: MARKER_TEXT_SIZE, bold: true },
  },
  { paint: paintMarker, hitTest: hitsMarker },
);

/** The one colour row an arrow drawing carries: the arrow's colour, with no width and no dash to set. */
function arrowColorStyle(color: string): SettingStyleDefinition {
  return fillColorDef(ARROW_COLOR_STYLE_ID, 'Arrow', color, true);
}

/** The marker's tail and tip in pane CSS px, or null while either anchor names no point. */
function markerAnchorsOf(
  context: GeometricDrawingContext,
): { readonly tail: PanePoint; readonly tip: PanePoint } | null {
  const [tailAnchor, tipAnchor] = context.anchors;
  if (tailAnchor === undefined || tipAnchor === undefined) {
    return null;
  }
  const tail = screenPointOf(context.host.geometry, tailAnchor, 'timePrice');
  const tip = screenPointOf(context.host.geometry, tipAnchor, 'timePrice');
  return tail === null || tip === null ? null : { tail, tip };
}

/** The marker on the pane: its body in the arrow's colour, then its text beside its tail. */
function paintMarker(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const anchors = markerAnchorsOf(context);
  if (anchors === null) {
    return;
  }
  paintMarkerShape(target.context, markerShapeOf(anchors.tail, anchors.tip), readArrowColor(context.settings));
  paintArrowText(context, target, markerTextAt(anchors.tail, anchors.tip));
}

/** Whether a press selects the marker: anywhere on the area its body covers. */
function hitsMarker(x: number, y: number, context: GeometricDrawingContext): boolean {
  const anchors = markerAnchorsOf(context);
  return anchors !== null && markerHits(x, y, markerShapeOf(anchors.tail, anchors.tip));
}

/** A marker's body: the outline filled and stroked in the arrow's colour, or the disc its anchors make. */
function paintMarkerShape(ctx: CanvasRenderingContext2D, shape: ArrowMarkerShape, color: string): void {
  if (shape.kind === 'disc') {
    drawFilledDisc(ctx, shape.centre, shape.radius, color);
    return;
  }
  drawFillPolygon(ctx, shape.vertices, color);
  strokeRoundOutline(ctx, shape.vertices, color, shape.lineWidth);
}

/** The disc a marker whose anchors name one point is drawn as, filled in the arrow's colour. */
function drawFilledDisc(ctx: CanvasRenderingContext2D, centre: PanePoint, radius: number, color: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** A closed outline stroked in one colour with round joins, so the marker's tip and barbs read soft. */
function strokeRoundOutline(
  ctx: CanvasRenderingContext2D,
  vertices: readonly PanePoint[],
  color: string,
  width: number,
): void {
  const [first, ...rest] = vertices;
  if (first === undefined) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const { x, y } of rest) {
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}
