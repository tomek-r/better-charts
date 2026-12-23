import { measureTextWidth } from '../../chart/engine/text/textMeasure';
import type { PaneSize } from './lineGeometry';
import type { FillDrawStyle } from './lineSettingsSchemas';

/**
 * The rounded card a tool writes its labels on: one background box around rows of text, measured and
 * painted in pane CSS px and held inside the pane. Range labels and position labels share it.
 */

/** The radius of a card's rounded corners, in pane CSS px. */
const CARD_RADIUS_PX = 4;

/** The padding between a card's edge and the writing it holds, in pane CSS px. */
const CARD_PADDING_X_PX = 8;
const CARD_PADDING_Y_PX = 4;

/** A row of writing takes 1.25 times its font size, the step a multi-line text takes in this app. */
const CARD_LINE_HEIGHT_FACTOR = 1.25;

/** The font a card is written in: the app's own, at a regular weight. */
const CARD_FONT_WEIGHT = '400';

const CARD_FONT_FAMILY = 'system-ui, sans-serif';

/** A card's box in pane CSS px. */
export interface LabelCardBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A card's size in pane CSS px. */
export interface LabelCardSize {
  readonly width: number;
  readonly height: number;
}

/** The rows a card writes, in what colour, on what background. */
export interface LabelCardContent {
  readonly rows: readonly string[];
  readonly color: string;
  readonly background: FillDrawStyle;
}

/** The font a card's rows are measured and painted with at `fontSize` pane CSS px. */
function labelCardFont(fontSize: number): string {
  return `${CARD_FONT_WEIGHT} ${fontSize}px ${CARD_FONT_FAMILY}`;
}

/** Sets the font a card's rows are measured and painted with at `fontSize` pane CSS px. */
export function setLabelCardFont(ctx: CanvasRenderingContext2D, fontSize: number): void {
  ctx.font = labelCardFont(fontSize);
}

/** The height one row of a card takes at `fontSize`, in pane CSS px. */
export function labelCardRowHeight(fontSize: number): number {
  return fontSize * CARD_LINE_HEIGHT_FACTOR;
}

/** The size a card takes around its rows, measured on the font already set on `ctx`. */
export function measureLabelCard(
  ctx: CanvasRenderingContext2D,
  rows: readonly string[],
  rowHeight: number,
): LabelCardSize {
  return cardSizeAround(
    rows.map((row) => ctx.measureText(row).width),
    rowHeight,
  );
}

/** The size a card takes around its rows, measured on the app's one shared text canvas. */
export function measureLabelCardText(rows: readonly string[], fontSize: number): LabelCardSize {
  const font = labelCardFont(fontSize);
  return cardSizeAround(
    rows.map((row) => measureTextWidth(row, font)),
    labelCardRowHeight(fontSize),
  );
}

/** The size a card takes around rows `rowWidths` wide at `rowHeight`, padding included. */
function cardSizeAround(rowWidths: readonly number[], rowHeight: number): LabelCardSize {
  return {
    width: Math.ceil(Math.max(...rowWidths)) + CARD_PADDING_X_PX * 2,
    height: rowHeight * rowWidths.length + CARD_PADDING_Y_PX * 2,
  };
}

/** `value` held between the pane's edges, so a box of `size` never paints past the pane. */
export function heldInsidePane(value: number, size: number, extent: number): number {
  return Math.max(0, Math.min(value, extent - size));
}

/** The box a card of `size` covers centred on `centreX` at `top`, held inside the pane. */
export function cardBoxCentredOn(centreX: number, top: number, size: LabelCardSize, page: PaneSize): LabelCardBox {
  return {
    left: heldInsidePane(centreX - size.width / 2, size.width, page.width),
    top: heldInsidePane(top, size.height, page.height),
    width: size.width,
    height: size.height,
  };
}

/** A fill's colour made opaque, so the chart never shows through a card painted in it. */
export function opaqueColorOf(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-f]{8}$/i.test(trimmed)) {
    return trimmed.slice(0, 7);
  }
  if (/^#[0-9a-f]{4}$/i.test(trimmed)) {
    return trimmed.slice(0, 4);
  }
  return color;
}

/** Whether a pane point lies inside a card's box, which is how a press on the card selects its drawing. */
export function insideLabelCard(box: LabelCardBox, x: number, y: number): boolean {
  return x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
}

/** Paints a card's background and every row of it centred, in the card's own writing colour. */
export function paintLabelCard(
  ctx: CanvasRenderingContext2D,
  box: LabelCardBox,
  rowHeight: number,
  content: LabelCardContent,
): void {
  if (content.background.visible) {
    ctx.beginPath();
    ctx.roundRect(box.left, box.top, box.width, box.height, CARD_RADIUS_PX);
    ctx.fillStyle = content.background.color;
    ctx.fill();
  }
  ctx.fillStyle = content.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const centerX = box.left + box.width / 2;
  content.rows.forEach((row, index) => {
    ctx.fillText(row, centerX, box.top + CARD_PADDING_Y_PX + rowHeight * (index + 0.5));
  });
}
