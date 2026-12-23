import { palette } from '../../../shared/theme/palette';
import { formatPointPrice } from '../../chart/engine/drawings/drawingRecord';
import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import { measureTextWidth } from '../../chart/engine/text/textMeasure';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { textFont } from '../geometry/canvasDraw';
import { distanceToSegment, type PanePoint } from '../geometry/lineGeometry';
import { fillColorDef, readFillStyle, textLookInputs } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { priceDigitsOf } from '../geometry/priceDigits';
import {
  LINE_ICON_FRAME,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextItalic,
  TEXT_COLOR_INPUT_ID,
} from '../lines/lineSettings';
import { noteAnchorOf, notePluginOf } from './noteDrawing';

/**
 * The Price label tool: one anchor whose price is written in a bubble beside it. The bubble's text,
 * colours and row defaults live here; the shared note anchor, handle and plugin shape come from
 * `noteDrawing`.
 */

/** The price label's bubble measures around its price text, in pane CSS px. */
const HORIZONTAL_PADDING = 10;
const VERTICAL_PADDING = 5;
const BUBBLE_CORNER_RADIUS = 3;

/** How far the bubble's box stands right of the anchor and above it. */
const POINTER_OFFSET_X = 9;
const POINTER_OFFSET_Y = 15;

/** Where the tail meets the bubble's bottom edge, measured from its left end. */
const TAIL_START_INSET = 12;
const TAIL_END_INSET = 5;

/** The bubble's outline width, its anchor dot and the tolerance a press near the tail may stray. */
const OUTLINE_WIDTH = 2;
const ANCHOR_DOT_RADIUS = 2.5;
const ANCHOR_DOT_OUTLINE_WIDTH = 1;
const POINTER_HIT_TOLERANCE = 3;

/** A full turn of the anchor dot's circle, in radians. */
const FULL_TURN = Math.PI * 2;

/** The price label's default text size. */
const PRICE_LABEL_FONT_SIZE = 14;

/** The row ids of the bubble's background and border colours. */
const BACKGROUND_STYLE_ID = 'background';
const BORDER_STYLE_ID = 'border';

/** The id of the shared text row the price label leaves out: its bubble has no editable caption. */
const OMITTED_TEXT_ROW_ID = 'text';

/** The Inputs tab: the price's colour, size, weight and slant, picked from the shared text rows. */
const PRICE_LABEL_INPUTS: readonly SettingInputDefinition[] = textLookInputs({
  color: palette.textBright,
  fontSize: PRICE_LABEL_FONT_SIZE,
  bold: true,
}).filter((input) => input.id !== OMITTED_TEXT_ROW_ID);

/** The Style tab: the bubble's background and border colours. */
const PRICE_LABEL_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(BACKGROUND_STYLE_ID, 'Background', palette.selection),
  fillColorDef(BORDER_STYLE_ID, 'Border', palette.selection),
];

/** The bubble outline the Price label icon draws: a speech bubble with a tail at its bottom left. */
const PRICE_LABEL_ICON_BUBBLE =
  'M 8.5 6.5 H 17.5 A 3 3 0 0 1 20.5 9.5 V 13.5 A 3 3 0 0 1 17.5 16.5 ' +
  'H 12.5 L 5.5 20.5 L 8.5 16.5 A 3 3 0 0 1 5.5 13.5 V 9.5 A 3 3 0 0 1 8.5 6.5 Z';

/** The icon: a speech bubble with a tail at its bottom left and a short price line inside. */
const PRICE_LABEL_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d={PRICE_LABEL_ICON_BUBBLE} />
      <path d="M 9.5 11.5 H 16.5" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The price text one drawing writes and the style it writes it in. */
interface PriceLabelText {
  readonly text: string;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;
}

/** The bubble's box in pane CSS px. */
interface PriceLabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where one bubble sits, how big it is and what it writes: the geometry paint and hit test share. */
interface PriceLabelLayout {
  readonly point: PanePoint;
  readonly box: PriceLabelBox;
  readonly text: PriceLabelText;
  readonly font: string;
}

/** The Price label tool: one anchor with a bubble holding its price. */
export const priceLabelPlugin = notePluginOf({
  id: 'priceLabel',
  label: 'Price label',
  icon: PRICE_LABEL_ICON,
  toolbarStyle: { fillColorId: BACKGROUND_STYLE_ID, textColorId: TEXT_COLOR_INPUT_ID },
  inputs: PRICE_LABEL_INPUTS,
  styles: PRICE_LABEL_STYLES,
  paint: paintPriceLabel,
  hitTest: hitPriceLabel,
});

/** The price text of one drawing, read from the anchor and the text rows. */
function priceLabelTextOf(context: GeometricDrawingContext, price: number): PriceLabelText {
  const settings = context.settings;
  return {
    text: formatPointPrice(price, priceDigitsOf(context.host)),
    fontSize: readTextFontSize(settings),
    bold: readTextBold(settings),
    italic: readTextItalic(settings),
    color: readTextColor(settings),
  };
}

/**
 * The bubble of one drawing, or null while its anchor is off the pane. The paint and the hit test both
 * measure here, so the box a press tests is the box that is painted.
 */
function priceLabelLayoutOf(context: GeometricDrawingContext): PriceLabelLayout | null {
  const anchor = noteAnchorOf(context);
  if (anchor === null) {
    return null;
  }
  const text = priceLabelTextOf(context, anchor.price);
  const font = textFont(text.fontSize, text.bold, text.italic);
  const width = measureTextWidth(text.text, font) + 2 * HORIZONTAL_PADDING;
  const height = text.fontSize + 2 * VERTICAL_PADDING;
  return {
    point: anchor.point,
    box: {
      x: anchor.point.x + POINTER_OFFSET_X,
      y: anchor.point.y - POINTER_OFFSET_Y - height,
      width,
      height,
    },
    text,
    font,
  };
}

/** Paints one price label: its bubble and tail, the price text and the anchor dot. */
function paintPriceLabel(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const canvas = target.context;
  const layout = priceLabelLayoutOf(context);
  if (layout === null) {
    return;
  }
  const background = readFillStyle(context.settings, BACKGROUND_STYLE_ID).color;
  const border = readFillStyle(context.settings, BORDER_STYLE_ID).color;
  canvas.save();
  canvas.beginPath();
  traceBubbleOutline(canvas, layout);
  canvas.fillStyle = background;
  canvas.fill();
  canvas.lineWidth = OUTLINE_WIDTH;
  canvas.strokeStyle = border;
  canvas.stroke();
  paintLabelText(canvas, layout);
  paintAnchorDot(canvas, layout.point, border);
  canvas.restore();
}

/**
 * Traces the bubble and its tail as one closed path: from the bubble's bottom edge to the anchor,
 * back to the bottom edge, then around the rounded box to where the path began.
 */
function traceBubbleOutline(canvas: CanvasRenderingContext2D, layout: PriceLabelLayout): void {
  const { x, y, width, height } = layout.box;
  const right = x + width;
  const bottom = y + height;
  const radius = BUBBLE_CORNER_RADIUS;
  canvas.moveTo(x + TAIL_START_INSET, bottom);
  canvas.lineTo(layout.point.x, layout.point.y);
  canvas.lineTo(x + TAIL_END_INSET, bottom);
  canvas.lineTo(x + radius, bottom);
  canvas.arcTo(x, bottom, x, y, radius);
  canvas.lineTo(x, y + radius);
  canvas.arcTo(x, y, right, y, radius);
  canvas.lineTo(right - radius, y);
  canvas.arcTo(right, y, right, bottom, radius);
  canvas.lineTo(right, bottom - radius);
  canvas.arcTo(right, bottom, x, bottom, radius);
  canvas.lineTo(x + TAIL_START_INSET, bottom);
  canvas.closePath();
}

/** Writes the price text centred in the bubble. */
function paintLabelText(canvas: CanvasRenderingContext2D, layout: PriceLabelLayout): void {
  canvas.font = layout.font;
  canvas.fillStyle = layout.text.color;
  canvas.textAlign = 'center';
  canvas.textBaseline = 'middle';
  canvas.fillText(layout.text.text, layout.box.x + layout.box.width / 2, layout.box.y + layout.box.height / 2);
}

/** Paints the anchor dot: a filled circle in the border colour with a surface outline. */
function paintAnchorDot(canvas: CanvasRenderingContext2D, point: PanePoint, color: string): void {
  canvas.beginPath();
  canvas.arc(point.x, point.y, ANCHOR_DOT_RADIUS, 0, FULL_TURN);
  canvas.fillStyle = color;
  canvas.fill();
  canvas.lineWidth = ANCHOR_DOT_OUTLINE_WIDTH;
  canvas.strokeStyle = palette.surface;
  canvas.stroke();
}

/** Whether a press selects the price label: on the bubble or within the tolerance of its pointer. */
function hitPriceLabel(x: number, y: number, context: GeometricDrawingContext): boolean {
  const layout = priceLabelLayoutOf(context);
  if (layout === null) {
    return false;
  }
  return boxHolds(layout.box, x, y) || nearPointerTip(x, y, layout);
}

/** Whether a pane point lies inside the bubble's box. */
function boxHolds(box: PriceLabelBox, x: number, y: number): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

/** Whether a pane point lies within the pointer tolerance of either edge of the bubble's tail. */
function nearPointerTip(x: number, y: number, layout: PriceLabelLayout): boolean {
  const bottom = layout.box.y + layout.box.height;
  const left = layout.box.x;
  const startBase: PanePoint = { x: left + TAIL_START_INSET, y: bottom };
  const endBase: PanePoint = { x: left + TAIL_END_INSET, y: bottom };
  return nearPointerLine(x, y, startBase, layout.point) || nearPointerLine(x, y, endBase, layout.point);
}

/** Whether a pane point lies within the pointer tolerance of the segment between two pane points. */
function nearPointerLine(x: number, y: number, from: PanePoint, to: PanePoint): boolean {
  return distanceToSegment(x, y, from.x, from.y, to.x, to.y) <= POINTER_HIT_TOLERANCE;
}
