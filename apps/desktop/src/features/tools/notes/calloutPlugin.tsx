// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { drawStyledSegment } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import { fillColorDef, readFillStyle, textLookInputs, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBlock,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME, readLineText, TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../lines/lineSettings';
import { calloutHolds, calloutOutlineOf, traceCalloutOutline } from './calloutOutline';
import { LEADER_POINT_COUNT, leaderPointsOf, shownLabelTextOf } from './leaderNote';
import { notePluginOf } from './noteDrawing';
import { boxHolds, layoutTextBlock, type TextBlockBox, type TextBlockLayout } from './textBlock';
import {
  paintNoteText,
  readTextNoteLook,
  type TextNoteFrame,
  type TextNoteLayout,
  type TextNoteLook,
} from './textNoteLayout';
import {
  MIN_TEXT_NOTE_WRAP_WIDTH,
  readTextNoteWrap,
  TEXT_NOTE_BACKGROUND_STYLE_ID,
  TEXT_NOTE_BORDER_STYLE_ID,
  TEXT_NOTE_WRAP_INPUTS,
  TEXT_NOTE_WRAP_WIDTH_INPUT_ID,
} from './textNoteSettings';
// jscpd:ignore-end

/**
 * The Callout tool: a rounded box centred on the point its second press places, with a wedge reaching out
 * to the point its first press placed and speaks of, typed in place. The box, the look it paints and the
 * editor over it live here; the outline of the box together with its wedge comes from `calloutOutline`, the
 * shared note anchor from `noteDrawing`, and the wrap rows, the wrap-width floor and the wrap grip's id
 * this tool shares with Text from `textNoteSettings`.
 */

/** What a callout's box is sized by and what it shows while its text is empty. */
const CALLOUT_PLACEHOLDER = 'Add text';

/** How far a callout's box pads its text on every side, in pane CSS px. */
const CALLOUT_PADDING = 10;

/** The corner radius of a callout's box, in pane CSS px. */
const CALLOUT_RADIUS = 8;

/** How thick the border a callout strokes its box and its wedge with is, in pane CSS px. */
const CALLOUT_BORDER_WIDTH = 2;

/** How thick the line that follows the pointer until the box is placed is, in pane CSS px. */
const CALLOUT_LEAD_WIDTH = 1;

/** The opacity the background a callout starts with carries, in percent. */
const CALLOUT_BACKGROUND_OPACITY_PERCENT = 70;

/** The background a callout starts with: the selection blue at 70% opacity. */
const CALLOUT_BACKGROUND_COLOR = withOpacityPercent(palette.selection, CALLOUT_BACKGROUND_OPACITY_PERCENT);

/** Where a callout's two anchors sit: the point the wedge touches first, the centre of the box second. */
const CALLOUT_POINT_INDEX = 0;
const CALLOUT_CENTRE_INDEX = 1;

/** The handle id of the circle handle that moves the point the wedge touches. */
const CALLOUT_POINT_HANDLE_ID = 'point';

/** The id of the square grip that sets a wrapped callout's wrap width: the wrap-width row's id, as Text has it. */
const WRAP_HANDLE_ID = TEXT_NOTE_WRAP_WIDTH_INPUT_ID;

/**
 * The part of the editor's own box that stays on the centre of the callout's box: its centre, so the
 * editor and the box the callout fills cover one another.
 */
const CALLOUT_EDITOR_ORIGIN: GeometricTextBlock['origin'] = { x: 0.5, y: 0.5 };

/** The Inputs tab: the rows of the text look in the bright text colour, then the rows of its wrap. */
const CALLOUT_INPUTS: readonly SettingInputDefinition[] = [
  ...textLookInputs({ color: palette.textBright }),
  ...TEXT_NOTE_WRAP_INPUTS,
];

/** The Style tab rows of a callout: its background at 70% of the selection blue and its border, both on. */
const CALLOUT_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', CALLOUT_BACKGROUND_COLOR, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.selection, true),
];

/**
 * One callout as its paint, hit test, editor, handles and drags read it: the box it fills, the text in it
 * and the two anchors that box is placed by.
 */
interface CalloutLayout extends TextNoteLayout {
  /** The point the wedge touches, the callout's first anchor. */
  readonly point: PanePoint;
  /** The centre of the box, the callout's second anchor. */
  readonly centre: PanePoint;
}

/** The icon: a rounded box across the frame, its wedge reaching out to the lower left corner of the frame. */
const CALLOUT_ICON: ChartToolIconSpec = {
  node: <path d="M 7 3 H 18 A 3 3 0 0 1 21 6 V 13 A 3 3 0 0 1 18 16 H 7 L 3 21 L 4 13 V 6 A 3 3 0 0 1 7 3 Z" />,
  ...LINE_ICON_FRAME,
};

/** The Callout tool: a press for the point its wedge touches, a press for the centre of its box, and its text. */
export const calloutPlugin = notePluginOf({
  id: 'callout',
  label: 'Callout',
  icon: CALLOUT_ICON,
  toolbarStyle: {
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: CALLOUT_INPUTS,
  styles: CALLOUT_STYLES,
  paint: paintCallout,
  hitTest: hitCallout,
  pointCount: LEADER_POINT_COUNT,
  bodyDragAnchors: calloutBodyDragAnchors,
  handlesFor: calloutHandles,
  textBlockOf: calloutBlockOf,
  isEmptyDrawing: isEmptyCallout,
});

/** The look a callout reads from its rows: its text rows, centred in its padding, wrapped while wrap is on. */
function calloutLookOf(settings: SettingValues): TextNoteLook {
  return readTextNoteLook(settings, calloutFrameOf(readTextNoteWrap(settings)));
}

/** The frame a callout lays its text out in: its padding, its centred text and the wrap width its rows give. */
function calloutFrameOf(wrapWidth: number | undefined): TextNoteFrame {
  return {
    paddingX: CALLOUT_PADDING,
    paddingY: CALLOUT_PADDING,
    align: 'center',
    placeholder: CALLOUT_PLACEHOLDER,
    ...(wrapWidth === undefined ? {} : { wrapWidth }),
  };
}

/**
 * One callout measured at the anchors it holds, or null while either of them is off the pane. The paint,
 * the hit test, the handles and the editor all measure here, so the box a press tests is the box that is
 * painted.
 */
function calloutLayoutOf(context: GeometricDrawingContext): CalloutLayout | null {
  const anchors = leaderPointsOf(context);
  if (anchors === null) {
    return null;
  }
  const [point, centre] = anchors;
  const look = calloutLookOf(context.settings);
  const text = readLineText(context.settings);
  const layout = layoutTextBlock(shownLabelTextOf({ text, placeholder: look.placeholder, look }), look);
  return { box: calloutBoxAt(centre, layout), layout, look, text, point, centre };
}

/** The box a callout fills, centred on the point its second press placed. */
function calloutBoxAt(centre: PanePoint, layout: TextBlockLayout): TextBlockBox {
  return {
    x: centre.x - layout.width / 2,
    y: centre.y - layout.height / 2,
    width: layout.width,
    height: layout.height,
  };
}

/** Paints one callout: its box with its wedge, and the text no editor holds. */
function paintCallout(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  if (context.isPreview) {
    paintCalloutLead(target, context);
    return;
  }
  const callout = calloutLayoutOf(context);
  if (callout === null) {
    return;
  }
  paintCalloutBox(target.context, callout, context.settings);
  paintNoteText(target.context, context, callout);
}

/**
 * Paints the line that follows the pointer from the point the wedge touches, until the second press places
 * the centre of the box: 1 px, solid, in the colour of the callout's border, whether that border is on or
 * off.
 */
function paintCalloutLead(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const anchors = leaderPointsOf(context);
  if (anchors === null) {
    return;
  }
  const [point, pointer] = anchors;
  const style = calloutLeadStyleOf(context.settings);
  drawStyledSegment(target.context, point.x, point.y, pointer.x, pointer.y, style);
}

/** The style of the line that follows the pointer: 1 px solid, in the colour of the callout's border row. */
function calloutLeadStyleOf(settings: SettingValues): LineDrawStyle {
  const border = readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID);
  return { visible: true, color: border.color, width: CALLOUT_LEAD_WIDTH, style: 'solid' };
}

/** Paints a callout's box and wedge: the background it fills while that is on, then its 2 px border. */
function paintCalloutBox(ctx: CanvasRenderingContext2D, callout: CalloutLayout, settings: SettingValues): void {
  const background = readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID);
  const border = readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID);
  ctx.save();
  traceCalloutOutline(ctx, calloutOutlineOf(callout.box, CALLOUT_RADIUS, callout.point));
  if (background.visible) {
    ctx.fillStyle = background.color;
    ctx.fill();
  }
  if (border.visible) {
    ctx.strokeStyle = border.color;
    ctx.lineWidth = CALLOUT_BORDER_WIDTH;
    ctx.stroke();
  }
  ctx.restore();
}

/** Whether a press selects a callout: in its box, or in the wedge that reaches out to its point. */
function hitCallout(x: number, y: number, context: GeometricDrawingContext): boolean {
  const callout = calloutLayoutOf(context);
  return callout !== null && calloutHolds(x, y, callout.box, CALLOUT_RADIUS, callout.point);
}

/** The block a press edits: the editor stands on the centre of the box with the look the box paints. */
function calloutBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const callout = calloutLayoutOf(context);
  if (callout === null) {
    return null;
  }
  return {
    box: callout.box,
    pivot: callout.centre,
    origin: CALLOUT_EDITOR_ORIGIN,
    look: callout.look,
    text: callout.text,
  };
}

/** Whether a callout has nothing written yet, which makes it a draft the app drops. */
function isEmptyCallout(settings: SettingValues): boolean {
  return readLineText(settings).trim() === '';
}

/**
 * The anchors a body drag moves: a press on the box moves its centre alone, and a press on the wedge
 * anywhere else moves the point the wedge touches and the box together.
 */
function calloutBodyDragAnchors(x: number, y: number, context: GeometricDrawingContext): readonly number[] | null {
  const callout = calloutLayoutOf(context);
  return callout !== null && boxHolds(callout.box, x, y) ? [CALLOUT_CENTRE_INDEX] : null;
}

/**
 * The handles a selected callout shows: a circle on the point the wedge touches, which moves that point
 * alone, and while its text wraps the square grip at the middle of the box's right edge.
 */
function calloutHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const callout = calloutLayoutOf(context);
  if (callout === null) {
    return [];
  }
  const pointHandle = anchorDragHandle(CALLOUT_POINT_HANDLE_ID, CALLOUT_POINT_INDEX, callout.point);
  return callout.look.wrapWidth === undefined ? [pointHandle] : [pointHandle, calloutWrapHandleOf(callout)];
}

/**
 * The square grip at the middle of a wrapped callout's right edge: a drag through it sets the width the
 * text alone wraps at and moves no anchor.
 */
function calloutWrapHandleOf(callout: CalloutLayout): GeometricHandle {
  const rightEdge = callout.box.x + callout.box.width;
  const middleEdge = callout.box.y + callout.box.height / 2;
  return {
    id: WRAP_HANDLE_ID,
    x: rightEdge,
    y: middleEdge,
    shape: 'square',
    onDrag: (anchors) => anchors.slice(),
    settingsDrag: (pointer) => ({ [WRAP_HANDLE_ID]: calloutWrapWidthAt(pointer.x, callout) }),
  };
}

/**
 * The wrap width a pointer at `pointerX` stands for: twice its distance from the centre of the box less
 * the padding on both sides, so the box's right edge stays under the pointer while the box keeps that
 * centre, and never below the narrowest width a note wraps at.
 */
function calloutWrapWidthAt(pointerX: number, callout: CalloutLayout): number {
  const halfWidth = pointerX - callout.centre.x - callout.look.paddingX;
  return Math.max(MIN_TEXT_NOTE_WRAP_WIDTH, Math.round(2 * halfWidth));
}
