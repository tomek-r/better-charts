import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { fillColorDef, readFillStyle, textLookInputs } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricTextBlock } from '../geometry/pointDrawingTool';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME, readLineText, TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../lines/lineSettings';
import { noteAnchorPoint, notePluginOf } from './noteDrawing';
import {
  boxHolds,
  layoutTextBlock,
  paintBlockBox,
  type TextBlockBox,
  type TextBlockBoxPaint,
  type TextBlockLayout,
} from './textBlock';
import {
  paintNoteText,
  readTextNoteLook,
  textNoteEditorBlock,
  type TextNoteCorner,
  type TextNoteLayout,
} from './textNoteLayout';
import { readTextNoteBoxPaint, TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The Pin tool: a map pin whose tip is its one anchor, and a card that shows its text only while the pointer
 * rests on the pin, while the pin is selected or while the editor holds it. The marker, the card and the
 * caret bridging them are painted here; the look, the editor block and the text painting the card shares
 * with Text come from `textNoteLayout`, and the note anchor, handle and plugin shape from `noteDrawing`.
 */

/** The row id of the pin marker's colour. */
const PIN_COLOR_STYLE_ID = 'markerColor';

/** What a pin's card shows while the pin's own text is empty. */
const PIN_PLACEHOLDER = 'Add text';

/** The text size a pin's card writes its text at, in pane CSS px. */
const PIN_FONT_SIZE = 14;

/** The padding a pin's card holds around its text on every side, in pane CSS px. */
const PIN_CARD_PADDING = 12;

/** The width a pin's card lays its text out at, in pane CSS px: the pane narrows it where it is narrower. */
const PIN_CARD_WIDTH = 236;

/** How much of the pane the card keeps clear at either side, in pane CSS px. */
const PIN_CARD_ROOM = 10;

/** The gap between the marker's top and a card above it, which the caret bridges, in pane CSS px. */
const PIN_CARD_GAP = 13;

/** The corner of a card its editor stands on while the card stands above the marker, its bottom edge held. */
const CARD_CORNER_ABOVE: TextNoteCorner = 'bottomLeft';

/** The corner of a card its editor stands on while the card stands below the tip, its top edge held. */
const CARD_CORNER_BELOW: TextNoteCorner = 'topLeft';

/** The caret bridging that gap: its width across the card's edge and its height into the gap, in pane CSS px. */
const PIN_CARET_WIDTH = 12;
const PIN_CARET_HEIGHT = 10;

/** How thick the card's border is drawn while its border row is on, in pane CSS px. */
const PIN_CARD_BORDER_WIDTH = 1;

/** The marker: its width, its height above the tip, and the radius of the round head its tip hangs from. */
const PIN_MARKER_WIDTH = 19;
const PIN_MARKER_HEIGHT = 26;
const PIN_HEAD_RADIUS = PIN_MARKER_WIDTH / 2;

/** The radius of the light round hole in the marker's head, in pane CSS px. */
const PIN_HOLE_RADIUS = 3;

/** The colour of that hole: the palette's brightest text, which reads as a hole through the marker. */
const PIN_HOLE_COLOR = palette.textBright;

/** The Inputs tab: the text row and the four rows of its look, in palette text at 14 px. */
const PIN_INPUTS: readonly SettingInputDefinition[] = textLookInputs({
  color: palette.text,
  fontSize: PIN_FONT_SIZE,
});

/** The Style tab rows of a pin: its marker's colour, and a raised card background over a strong border, both on. */
const PIN_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(PIN_COLOR_STYLE_ID, 'Marker', palette.selection),
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', palette.raised, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.borderStrong, true),
];

/** The icon: a map pin whose round head carries a hole and whose tip reaches the foot of the frame. */
const PIN_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M 12 22 C 12 22 5 16 5 11 A 7 7 0 0 1 19 11 C 19 16 12 22 12 22 Z" />
      <circle cx="12" cy="11" r="2.8" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Pin tool: one anchor at the tip of a map pin, whose card shows while the pointer rests on the pin. */
export const pinPlugin = notePluginOf({
  id: 'pin',
  label: 'Pin',
  icon: PIN_ICON,
  toolbarStyle: {
    fillColorId: PIN_COLOR_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: PIN_INPUTS,
  styles: PIN_STYLES,
  paint: paintPin,
  hitTest: hitPin,
  textBlockOf: pinBlockOf,
  tracksHover: true,
});

/** One pin as its paint and its hit test read it: the tip of its marker and the card standing at it, if any. */
interface PinLayout {
  readonly tip: PanePoint;
  /** The card the pin stands; null while the pin is neither hovered, selected nor edited. */
  readonly card: PinCard | null;
}

/** A pin's card: where it stands, the text laid out in it and the caret and gap it bridges. */
type PinCard = PinCardPlace & TextNoteLayout;

/** The caret of a card: the x it stands at, its base on the card's edge and its apex into the gap. */
interface PinCaret {
  readonly x: number;
  readonly baseY: number;
  readonly apexY: number;
}

/**
 * Where a card stands: the box it covers, the corner its editor stands on, the caret pointing at the marker
 * and the gap the caret bridges.
 */
interface PinCardPlace {
  readonly box: TextBlockBox;
  readonly standing: TextNoteCorner;
  readonly caret: PinCaret;
  readonly gap: TextBlockBox;
}

/** One pin laid out at the point its anchor names, or null while the anchor is off the pane. */
function pinLayoutOf(context: GeometricDrawingContext): PinLayout | null {
  const tip = noteAnchorPoint(context);
  if (tip === null) {
    return null;
  }
  return { tip, card: pinCardOf(context, tip) };
}

/** The card standing at a pin's tip, or null while the pin shows none: hovered, selected or edited only. */
function pinCardOf(context: GeometricDrawingContext, tip: PanePoint): PinCard | null {
  if (!cardStands(context)) {
    return null;
  }
  const pane = context.host.geometry.viewport().chartRect;
  const cardWidth = Math.min(PIN_CARD_WIDTH, pane.width - 2 * PIN_CARD_ROOM);
  const look = readTextNoteLook(context.settings, {
    paddingX: PIN_CARD_PADDING,
    paddingY: PIN_CARD_PADDING,
    align: 'left',
    wrapWidth: cardWidth - 2 * PIN_CARD_PADDING,
    placeholder: PIN_PLACEHOLDER,
  });
  const text = readLineText(context.settings);
  const layout = layoutTextBlock(text === '' ? PIN_PLACEHOLDER : text, look);
  const place = pinCardPlaceOf(tip, layout, pane);
  return { ...place, layout, look, text };
}

/** Whether a pin stands its card: while the pointer rests on it, while it is selected or while its editor holds it. */
function cardStands(context: GeometricDrawingContext): boolean {
  return context.hovered === true || context.selected || context.editingText === true;
}

/** Whether a standing card paints its body: an empty pin keeps it bare until its editor holds it. */
function cardPaints(context: GeometricDrawingContext, text: string): boolean {
  return context.editingText === true || text !== '';
}

/**
 * Where a card of that size stands against the marker at `tip` in a pane whose box is `pane`, in pane CSS px:
 * above the marker while the pane has the room, below the tip otherwise, and slid in sideways to keep its
 * room from the pane's sides while its caret stays on the point.
 */
function pinCardPlaceOf(tip: PanePoint, size: TextBlockLayout, pane: TextBlockBox): PinCardPlace {
  const markerTop = tip.y - PIN_MARKER_HEIGHT;
  const aboveTop = markerTop - PIN_CARD_GAP - size.height;
  if (aboveTop < pane.y) {
    return cardPlaceAt(cardBoxOf(tip.x, tip.y + PIN_CARD_GAP, size, pane), tip.x, tip.y, CARD_CORNER_BELOW);
  }
  return cardPlaceAt(cardBoxOf(tip.x, aboveTop, size, pane), tip.x, markerTop, CARD_CORNER_ABOVE);
}

/** A card's box: its size, its top at `top` and its left edge kept its room from either side of the pane. */
function cardBoxOf(tipX: number, top: number, size: TextBlockLayout, pane: TextBlockBox): TextBlockBox {
  const leftmost = pane.x + PIN_CARD_ROOM;
  const rightmost = pane.x + pane.width - PIN_CARD_ROOM - size.width;
  return {
    x: Math.min(Math.max(tipX - size.width / 2, leftmost), rightmost),
    y: top,
    width: size.width,
    height: size.height,
  };
}

/**
 * A card's box with the corner its editor stands on, the caret and the gap it bridges: `reachY` is the edge
 * of the marker the card faces, the marker's top while the card stands above the marker and the tip while it
 * stands below.
 */
function cardPlaceAt(box: TextBlockBox, caretX: number, reachY: number, standing: TextNoteCorner): PinCardPlace {
  const baseY = cardEdgeNearest(box, reachY);
  return {
    box,
    standing,
    caret: { x: caretX, baseY, apexY: baseY + PIN_CARET_HEIGHT * Math.sign(reachY - baseY) },
    gap: {
      x: caretX - PIN_CARET_WIDTH / 2,
      y: Math.min(baseY, reachY),
      width: PIN_CARET_WIDTH,
      height: Math.abs(reachY - baseY),
    },
  };
}

/** The edge of a box nearest a pane y: its top while the y lies above the box's middle, its bottom otherwise. */
function cardEdgeNearest(box: TextBlockBox, y: number): number {
  return y <= box.y + box.height / 2 ? box.y : box.y + box.height;
}

/** Paints one pin: its marker at the tip, and its card with the caret where the card paints. */
function paintPin(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const pin = pinLayoutOf(context);
  if (pin === null) {
    return;
  }
  const canvas = target.context;
  paintPinMarker(canvas, pin.tip, readFillStyle(context.settings, PIN_COLOR_STYLE_ID).color);
  const card = pin.card;
  if (card === null || !cardPaints(context, card.text)) {
    return;
  }
  const boxPaint = cardBoxPaintOf(context.settings);
  paintBlockBox(canvas, card.box, boxPaint);
  paintPinCaret(canvas, card.caret, boxPaint);
  paintNoteText(canvas, context, card);
}

/** The card's own paint: the background and border rows the notes share, its border as thick as the caret's. */
function cardBoxPaintOf(settings: SettingValues): TextBlockBoxPaint {
  return { ...readTextNoteBoxPaint(settings), borderWidth: PIN_CARD_BORDER_WIDTH };
}

/** Paints one marker: its body in the marker colour, then the light round hole in its head. */
function paintPinMarker(canvas: CanvasRenderingContext2D, tip: PanePoint, color: string): void {
  canvas.save();
  canvas.beginPath();
  tracePinMarker(canvas, tip);
  canvas.fillStyle = color;
  canvas.fill();
  canvas.beginPath();
  canvas.arc(tip.x, headYOf(tip), PIN_HOLE_RADIUS, 0, Math.PI * 2);
  canvas.fillStyle = PIN_HOLE_COLOR;
  canvas.fill();
  canvas.restore();
}

/** The y of the middle of a marker's round head, which its hole is centred on. */
function headYOf(tip: PanePoint): number {
  return tip.y - PIN_MARKER_HEIGHT + PIN_HEAD_RADIUS;
}

/**
 * Traces the map pin: its round head, and the two sides that leave the head where they are tangent to it and
 * run down to the tip, so the outline is one shape and not a circle laid over a point.
 */
function tracePinMarker(canvas: CanvasRenderingContext2D, tip: PanePoint): void {
  const headY = headYOf(tip);
  const tangentAngle = Math.acos(PIN_HEAD_RADIUS / (PIN_MARKER_HEIGHT - PIN_HEAD_RADIUS));
  const leftAngle = Math.PI / 2 + tangentAngle;
  canvas.moveTo(tip.x + PIN_HEAD_RADIUS * Math.cos(leftAngle), headY + PIN_HEAD_RADIUS * Math.sin(leftAngle));
  canvas.arc(tip.x, headY, PIN_HEAD_RADIUS, leftAngle, Math.PI / 2 - tangentAngle);
  canvas.lineTo(tip.x, tip.y);
  canvas.closePath();
}

/**
 * Paints the caret bridging the card and the marker in the card's own colours: its body in the card's
 * background, reaching one border width into the card so the card's border runs not across its base, and
 * its two slanted sides alone in the card's border.
 */
function paintPinCaret(canvas: CanvasRenderingContext2D, caret: PinCaret, paint: TextBlockBoxPaint): void {
  if (paint.fill === undefined && paint.border === undefined) {
    return;
  }
  const borderWidth = paint.borderWidth ?? PIN_CARD_BORDER_WIDTH;
  canvas.save();
  if (paint.fill !== undefined) {
    fillCaretBody(canvas, caret, paint.fill, borderWidth);
  }
  if (paint.border !== undefined) {
    strokeCaretSides(canvas, caret, paint.border, borderWidth);
  }
  canvas.restore();
}

/** Traces a caret's two slanted sides, from one base corner on the card's edge through the apex to the other. */
function traceCaretSides(canvas: CanvasRenderingContext2D, caret: PinCaret): void {
  canvas.moveTo(caret.x - PIN_CARET_WIDTH / 2, caret.baseY);
  canvas.lineTo(caret.x, caret.apexY);
  canvas.lineTo(caret.x + PIN_CARET_WIDTH / 2, caret.baseY);
}

/** The y a caret's fill closes at inside the card: its base one border width towards the card's interior. */
function caretInnerYOf(caret: PinCaret, borderWidth: number): number {
  return caret.baseY - Math.sign(caret.apexY - caret.baseY) * borderWidth;
}

/** Fills a caret's body: its two slanted sides closed one border width inside the card, hiding its border there. */
function fillCaretBody(canvas: CanvasRenderingContext2D, caret: PinCaret, color: string, borderWidth: number): void {
  const innerY = caretInnerYOf(caret, borderWidth);
  canvas.beginPath();
  traceCaretSides(canvas, caret);
  canvas.lineTo(caret.x + PIN_CARET_WIDTH / 2, innerY);
  canvas.lineTo(caret.x - PIN_CARET_WIDTH / 2, innerY);
  canvas.closePath();
  canvas.fillStyle = color;
  canvas.fill();
}

/** Strokes a caret's two slanted sides alone, leaving the card's own border to run under its base. */
function strokeCaretSides(canvas: CanvasRenderingContext2D, caret: PinCaret, color: string, lineWidth: number): void {
  canvas.beginPath();
  traceCaretSides(canvas, caret);
  canvas.strokeStyle = color;
  canvas.lineWidth = lineWidth;
  canvas.stroke();
}

/** Whether a press selects a pin: on its marker, or on the card it paints while the pointer rests on the pin. */
function hitPin(x: number, y: number, context: GeometricDrawingContext): boolean {
  const pin = pinLayoutOf(context);
  if (pin === null) {
    return false;
  }
  if (pointerOnMarker(pin.tip, x, y)) {
    return true;
  }
  const card = pin.card;
  return card !== null && cardPaints(context, card.text) && pointerOnCard(card, x, y);
}

/** Whether the pointer rests on a marker: the box the pin covers above its tip, its edges included. */
function pointerOnMarker(tip: PanePoint, x: number, y: number): boolean {
  return boxHolds(markerBoxOf(tip), x, y);
}

/** The box a marker covers above its tip, its edges included. */
function markerBoxOf(tip: PanePoint): TextBlockBox {
  return {
    x: tip.x - PIN_MARKER_WIDTH / 2,
    y: tip.y - PIN_MARKER_HEIGHT,
    width: PIN_MARKER_WIDTH,
    height: PIN_MARKER_HEIGHT,
  };
}

/** Whether the pointer rests on an open card, or on the gap its caret bridges to the marker. */
function pointerOnCard(card: PinCard, x: number, y: number): boolean {
  return boxHolds(card.box, x, y) || boxHolds(card.gap, x, y);
}

/**
 * The block a press edits and a placement opens the editor on: the card's box while the card paints, the
 * marker's box while it paints nothing, and the corner the card stands on is the corner the editor stands on
 * either way.
 */
function pinBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const pin = pinLayoutOf(context);
  if (pin === null) {
    return null;
  }
  const card = pin.card;
  if (card === null) {
    return null;
  }
  const block = textNoteEditorBlock(card, card.standing);
  return cardPaints(context, card.text) ? block : { ...block, box: markerBoxOf(pin.tip) };
}
