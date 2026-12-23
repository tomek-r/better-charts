import { palette } from '../../../shared/theme/palette';
import { PRICE_PANE } from '../../chart/engine/drawings/drawingPaneStore';
import {
  isFiniteInteger,
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { fractionalSlotOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { fillColorDef, textLookInputs } from '../geometry/lineSettingsSchemas';
import type { PanePoint } from '../geometry/lineGeometry';
import {
  anchorDragHandle,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBlock,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME, readLineText, TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../lines/lineSettings';
import { NOTE_ANCHOR_INDEX, noteAnchorTime, notePluginOf } from './noteDrawing';
import {
  SIGNPOST_POSITION_LIMIT,
  bounded,
  signpostHeightOf,
  signpostPositionAt,
  type SignpostBar,
  type SignpostFrame,
  type SignpostHeight,
} from './signpostGeometry';
import {
  boxHolds,
  layoutTextBlock,
  paintBlockBox,
  type TextBlockBox,
  type TextBlockBoxPaint,
  type TextBlockLayout,
} from './textBlock';
import { paintNoteText, readTextNoteLook, type TextNoteLayout, type TextNoteLook } from './textNoteLayout';
import { readTextNoteBoxPaint, TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The Signpost tool: a label on a pole that stands on a bar. Its one anchor holds the time it stands at and
 * its Position row the height the label's outer edge stands at, away from the bar under that time; the pole,
 * the label and the way both are painted live here, on the text block the text notes share.
 */

/** The chart host a signpost reads its bar, its pane and its price scale from. */
type SignpostHost = GeometricDrawingContext['host'];

/** The placeholder a signpost's label shows while its text is empty. */
const SIGNPOST_PLACEHOLDER = 'Add text';

/** The text size a signpost starts at, in pane CSS px. */
const SIGNPOST_FONT_SIZE = 12;

/** How much padding a signpost's label holds at either side of its text, in pane CSS px. */
const SIGNPOST_PADDING_X = 8;

/** How much padding a signpost's label holds above and below its text, in pane CSS px. */
const SIGNPOST_PADDING_Y = 6;

/** The width a signpost's label wraps its text at, its box as wide as its longest line, in pane CSS px. */
const SIGNPOST_MAX_WIDTH = 134;

/** The corner radius of a signpost's label, in pane CSS px. */
const SIGNPOST_LABEL_RADIUS = 4;

/** How far off the bar's price the pole's foot stands, toward the label, in pane CSS px. */
const POLE_FOOT_OFFSET = 3;

/** How thick the pole is, in pane CSS px. */
const POLE_WIDTH = 1;

/** How near the pole a press still selects the signpost, in pane CSS px. */
const POLE_HIT_RADIUS = 3;

/** How far inside the pane's top and its bottom the label's outer edge stays, in pane CSS px. */
const PANE_INSET = 2;

/** The position a signpost starts at, in per cent of the room between its bar and the pane's edge. */
const DEFAULT_POSITION = 50;

/** The input id of the row that sets the height a signpost's label stands at. */
const POSITION_INPUT_ID = 'position';

/** The handle id of the round handle on the middle of the label's outer edge. */
const SIGNPOST_HANDLE_ID = 'label';

/** The anchor kind a signpost places: its time alone, its height coming from its settings. */
const SIGNPOST_ANCHOR_KIND = 'time' as const;

/** How much of the editor's box stays on the label's outer edge middle while that edge is the box's top. */
const EDITOR_ORIGIN_AT_TOP = { x: 0.5, y: 0 } as const;

/** The same while the label's outer edge is the bottom of its box, which the editor then grows up from. */
const EDITOR_ORIGIN_AT_BOTTOM = { x: 0.5, y: 1 } as const;

/**
 * The Inputs tab: the text row and the four rows of its look, in the palette's text colour at 12 px, and
 * the position row the height comes from.
 */
const SIGNPOST_INPUTS: readonly SettingInputDefinition[] = [
  ...textLookInputs({ color: palette.text, fontSize: SIGNPOST_FONT_SIZE }),
  settingInput('int', POSITION_INPUT_ID, 'Position (%)', DEFAULT_POSITION, {
    minValue: -SIGNPOST_POSITION_LIMIT,
    maxValue: SIGNPOST_POSITION_LIMIT,
    step: 1,
  }),
];

/** The Style tab rows of a signpost: a raised background and a strong border, both on. */
const SIGNPOST_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', palette.raised, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.borderStrong, true),
];

/** The icon: a sign board across the frame on a pole that reaches its foot. */
const SIGNPOST_ICON: ChartToolIconSpec = {
  node: <path d="M 4 5 H 17 L 21 9.5 L 17 14 H 4 Z M 11 13 H 13 V 22 H 11 Z" />,
  ...LINE_ICON_FRAME,
};

/** The Signpost tool: one time anchor and a label on a pole that stands on the bar under it. */
export const signpostPlugin = notePluginOf({
  id: 'signpost',
  label: 'Signpost',
  icon: SIGNPOST_ICON,
  anchorKind: SIGNPOST_ANCHOR_KIND,
  toolbarStyle: {
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: SIGNPOST_INPUTS,
  styles: SIGNPOST_STYLES,
  paint: paintSignpost,
  hitTest: hitSignpost,
  textBlockOf: signpostBlockOf,
  settingsAtSpot: signpostSettingsAtSpot,
  handlesFor: signpostHandles,
  isEmptyDrawing: signpostIsEmpty,
});

/** One signpost laid out: the label it paints, the pole the label stands on and the point its handle holds. */
interface SignpostLayout {
  readonly label: TextNoteLayout;
  readonly pole: SignpostPole;
  /** The middle of the label's outer edge, which the handle holds and the editor stands on. */
  readonly outerEdgeMiddle: PanePoint;
  /** The pixel direction the label stands from its bar in: 1 downwards, -1 upwards. */
  readonly direction: number;
}

/** The pole of a signpost, in pane CSS px: the line its label stands on. */
interface SignpostPole {
  readonly x: number;
  readonly footY: number;
  readonly headY: number;
}

/** The part of a chart pane a signpost reads: its height and whether it reads the chart's bars. */
interface SignpostPane {
  readonly height: number;
  readonly readsBars: boolean;
}

/** The look of a signpost's label: its text rows, centred in its padding, wrapped at its max width. */
function signpostLookOf(settings: SettingValues): TextNoteLook {
  return readTextNoteLook(settings, {
    paddingX: SIGNPOST_PADDING_X,
    paddingY: SIGNPOST_PADDING_Y,
    align: 'center',
    maxWidth: SIGNPOST_MAX_WIDTH,
    placeholder: SIGNPOST_PLACEHOLDER,
  });
}

/** The position a signpost reads from its rows, kept inside the range its row offers. */
function readSignpostPosition(settings: SettingValues): number {
  const position = settings[POSITION_INPUT_ID];
  if (!isFiniteInteger(position)) {
    return DEFAULT_POSITION;
  }
  return bounded(position, -SIGNPOST_POSITION_LIMIT, SIGNPOST_POSITION_LIMIT);
}

/**
 * The pane a signpost stands on: the price pane on a chart of one pane, the pane of its own drawing
 * otherwise, or the pane of the gesture while the drawing is still a preview held by no drawing of its own.
 * The viewport's chart rect answers the height of the pane the call runs on.
 */
function signpostPaneOf(host: SignpostHost, drawingId: string | null): SignpostPane | null {
  const { height } = host.geometry.viewport().chartRect;
  const panes = host.panes;
  if (panes === undefined) {
    return { height, readsBars: true };
  }
  const paneId = drawingId === null ? panes.gesturePane() : panes.paneOf(drawingId);
  if (paneId === undefined) {
    return null;
  }
  return { height, readsBars: paneId === PRICE_PANE };
}

/** The frame a signpost measures its height in: its bar at that time, its pane and its price scale. */
function signpostFrameOf(host: SignpostHost, pane: SignpostPane, timeMs: number): SignpostFrame {
  return {
    bar: pane.readsBars ? signpostBarOf(host, timeMs) : null,
    paneHeight: pane.height,
    priceToY: (price) => host.geometry.priceToY(price),
  };
}

/** The bar the signpost stands on at that time, or null while the chart holds no bar there. */
function signpostBarOf(host: SignpostHost, timeMs: number): SignpostBar | null {
  const barSeries = host.barSeries;
  const bar = barSeries.bars[Math.round(fractionalSlotOf(barSeries, timeMs))];
  return bar === undefined ? null : { high: bar.high, low: bar.low };
}

/**
 * One signpost laid out at the time its anchor names and the height its position names, or null while the
 * anchor is off the pane. The paint, the hit test, the editor and the handle all measure here, so the label
 * a press tests is the label that is painted.
 */
function signpostLayoutOf(context: GeometricDrawingContext): SignpostLayout | null {
  const timeMs = noteAnchorTime(context.anchors);
  const pane = signpostPaneOf(context.host, context.drawingId);
  if (timeMs === null || pane === null) {
    return null;
  }
  const middleX = context.host.geometry.timeToX(timeMs);
  if (!Number.isFinite(middleX)) {
    return null;
  }
  const frame = signpostFrameOf(context.host, pane, timeMs);
  const height = signpostHeightOf(frame, readSignpostPosition(context.settings));
  const look = signpostLookOf(context.settings);
  const text = readLineText(context.settings);
  const layout = layoutTextBlock(text === '' ? look.placeholder : text, look);
  const box = labelBoxOf(middleX, height, layout, pane.height);
  return {
    label: { box, layout, look, text },
    pole: poleOf(box, height),
    outerEdgeMiddle: outerEdgeMiddleOf(box, height.direction),
    direction: height.direction,
  };
}

/**
 * The label's box: as wide as its longest line and centred on the time, which lets it leave the pane with
 * its bar, its outer edge standing on the height the position names.
 */
function labelBoxOf(
  middleX: number,
  height: SignpostHeight,
  layout: TextBlockLayout,
  paneHeight: number,
): TextBlockBox {
  const outerY = outerEdgeYOf(height, layout.height, paneHeight);
  return {
    x: middleX - layout.width / 2,
    y: height.direction > 0 ? outerY - layout.height : outerY,
    width: layout.width,
    height: layout.height,
  };
}

/**
 * The pane y the label's outer edge stands at: the height the position names, kept 2 px inside the pane's
 * top and its bottom, then pushed outward while the label's inner edge would reach over the pole's foot.
 */
function outerEdgeYOf(height: SignpostHeight, labelHeight: number, paneHeight: number): number {
  const keptY = bounded(height.outerEdgeY, PANE_INSET, paneHeight - PANE_INSET);
  const footY = poleFootYOf(height);
  const innerY = keptY - height.direction * labelHeight;
  const reachesFoot = (innerY - footY) * height.direction < 0;
  return reachesFoot ? footY + height.direction * labelHeight : keptY;
}

/** The pane y the pole's foot stands at: 3 px off the bar's price, toward the label. */
function poleFootYOf(height: SignpostHeight): number {
  return height.standingY + height.direction * POLE_FOOT_OFFSET;
}

/** The pole from its foot to the label's inner edge, on the middle of the label's box. */
function poleOf(box: TextBlockBox, height: SignpostHeight): SignpostPole {
  const innerY = height.direction > 0 ? box.y : box.y + box.height;
  return { x: box.x + box.width / 2, footY: poleFootYOf(height), headY: innerY };
}

/** The middle of a label's outer edge, the edge it faces away from its bar with. */
function outerEdgeMiddleOf(box: TextBlockBox, direction: number): PanePoint {
  return { x: box.x + box.width / 2, y: direction > 0 ? box.y + box.height : box.y };
}

/** The box paint of a signpost: its background and border while their rows are on, its corners round at 4 px. */
function signpostBoxPaintOf(settings: SettingValues): TextBlockBoxPaint {
  return { ...readTextNoteBoxPaint(settings), radius: SIGNPOST_LABEL_RADIUS };
}

/** Paints one signpost: its pole, its label's box and the text no editor holds. */
function paintSignpost(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const signpost = signpostLayoutOf(context);
  if (signpost === null) {
    return;
  }
  const canvas = target.context;
  paintPole(canvas, signpost.pole);
  paintBlockBox(canvas, signpost.label.box, signpostBoxPaintOf(context.settings));
  paintNoteText(canvas, context, signpost.label);
}

/** Draws a signpost's pole: 1 px of the muted colour, from its foot to the label's inner edge. */
function paintPole(ctx: CanvasRenderingContext2D, pole: SignpostPole): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pole.x, pole.footY);
  ctx.lineTo(pole.x, pole.headY);
  ctx.strokeStyle = palette.muted;
  ctx.lineWidth = POLE_WIDTH;
  ctx.stroke();
  ctx.restore();
}

/** Whether a press selects a signpost: inside its label's box, or within 3 px of its pole. */
function hitSignpost(x: number, y: number, context: GeometricDrawingContext): boolean {
  const signpost = signpostLayoutOf(context);
  if (signpost === null) {
    return false;
  }
  return boxHolds(signpost.label.box, x, y) || poleHolds(signpost.pole, x, y);
}

/** Whether a press at (x, y) lies within the pole's hit radius of its line. */
function poleHolds(pole: SignpostPole, x: number, y: number): boolean {
  const top = Math.min(pole.footY, pole.headY);
  const bottom = Math.max(pole.footY, pole.headY);
  return Math.hypot(x - pole.x, y - bounded(y, top, bottom)) <= POLE_HIT_RADIUS;
}

/**
 * The block a press edits: the editor stands on the middle of the label's outer edge, with the look it
 * paints, its origin keeping that middle on the edge the editor grows away from.
 */
function signpostBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const signpost = signpostLayoutOf(context);
  if (signpost === null) {
    return null;
  }
  const { box, look, text } = signpost.label;
  return { box, pivot: signpost.outerEdgeMiddle, origin: editorOriginOf(signpost.direction), look, text };
}

/** The editor's origin for the pixel direction the label stands in: the top of its box or its bottom. */
function editorOriginOf(direction: number): GeometricTextBlock['origin'] {
  return direction > 0 ? EDITOR_ORIGIN_AT_BOTTOM : EDITOR_ORIGIN_AT_TOP;
}

/** The one round handle on the middle of the label's outer edge, which moves the time and the height together. */
function signpostHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const signpost = signpostLayoutOf(context);
  if (signpost === null) {
    return [];
  }
  return [anchorDragHandle(SIGNPOST_HANDLE_ID, NOTE_ANCHOR_INDEX, signpost.outerEdgeMiddle)];
}

/**
 * The position a spot on the pane names at the time the signpost's anchor holds, so a preview follows the
 * pointer and a drag reads its height from the pointer it ends on.
 */
function signpostSettingsAtSpot(
  spot: PanePoint,
  anchors: readonly GeometricAnchor[],
  host: SignpostHost,
): SettingValues {
  const timeMs = noteAnchorTime(anchors);
  const pane = signpostPaneOf(host, null);
  if (timeMs === null || pane === null) {
    return {};
  }
  const frame = signpostFrameOf(host, pane, timeMs);
  const position = signpostPositionAt(frame, { y: spot.y, price: host.geometry.yToPrice(spot.y) });
  return { [POSITION_INPUT_ID]: position };
}

/** A signpost with nothing written in it is a draft: it leaves nothing once its editor closes empty. */
function signpostIsEmpty(settings: SettingValues): boolean {
  return readLineText(settings) === '';
}
