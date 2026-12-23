import { measureTextWidth } from '../../chart/engine/text/textMeasure';
import { textFont } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import type { TextHorizontalAlign } from '../geometry/lineSettingsSchemas';

/**
 * The pure text block the note tools share: the lines a text wraps into at the width it is given, the size
 * of the padded box that holds them, the paint of that text inside the box and of the rounded box behind
 * it, and the press test on the box. A text is broken at its line breaks, and wrapped greedily at its
 * spaces when a look names a wrap width or a max width, a word wider than that width broken between its
 * characters.
 */

/**
 * How many font sizes tall one line of a block's text is, which the inline text editor's css writes too, so
 * a text does not jump height when its edit ends.
 */
export const TEXT_LINE_HEIGHT = 1.25;

/** How a block of text looks: the font it is written in, its padding, its alignment and the width it wraps at. */
export interface TextBlockLook {
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly paddingX: number;
  readonly paddingY: number;
  readonly align: TextHorizontalAlign;
  /**
   * The width the text alone wraps at, without the padding, which the box around it takes too; a look that
   * names neither this nor a max width breaks the text only at its line breaks.
   */
  readonly wrapWidth?: number;
  /**
   * The width the text alone wraps at, without the padding, while the box around it is as wide as its
   * longest line; a look names a wrap width or a max width, never both.
   */
  readonly maxWidth?: number;
}

/** A text block laid out: its lines, the padded box that holds them and the height one line takes. */
export interface TextBlockLayout {
  readonly lines: readonly string[];
  /** The width of the box, padding included: the wrap width while one is given, the widest line otherwise. */
  readonly width: number;
  /** The height of the box, padding included. */
  readonly height: number;
  readonly lineHeight: number;
}

/** A box in pane CSS px. */
export interface TextBlockBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Four corner radii of a box, in pane CSS px, from its top left corner clockwise. */
export type TextBlockCornerRadii = readonly [number, number, number, number];

/** What a block's rounded box is painted as; a box given no colour is neither filled nor outlined. */
export interface TextBlockBoxPaint {
  /** One radius for every corner, or its four corners from the top left corner clockwise. */
  readonly radius: number | TextBlockCornerRadii;
  readonly fill?: string;
  readonly border?: string;
  readonly borderWidth?: number;
}

/** The outline width of a box whose border names no width of its own. */
const DEFAULT_BORDER_WIDTH = 1;

/** The lines a text lays out as, at the size, the padding and the width its look wraps at. */
export function layoutTextBlock(text: string, look: TextBlockLook): TextBlockLayout {
  const font = textFont(look.fontSize, look.bold, look.italic);
  const lines = text.split('\n').flatMap((paragraph) => paragraphLinesOf(paragraph, font, look));
  const lineHeight = look.fontSize * TEXT_LINE_HEIGHT;
  return {
    lines,
    width: layoutWidthOf(lines, font, look),
    height: lines.length * lineHeight + look.paddingY * 2,
    lineHeight,
  };
}

/** The lines one paragraph of a text takes: itself, or its wrapped lines at the width the look wraps at. */
function paragraphLinesOf(paragraph: string, font: string, look: TextBlockLook): readonly string[] {
  const wrapWidth = wrappingWidthOf(look);
  if (wrapWidth === undefined) {
    return [paragraph];
  }
  return wrapParagraph(paragraph, font, wrapWidth);
}

/** The width a look wraps its text at: its wrap width, or its max width while it names no wrap width. */
function wrappingWidthOf(look: TextBlockLook): number | undefined {
  return look.wrapWidth ?? look.maxWidth;
}

/**
 * One paragraph wrapped greedily at its spaces into lines that fit the width, an empty paragraph keeping its
 * own empty line. A word wider than the width is broken between its characters, and the space a line wraps
 * at ends the upper line, so neither line keeps it.
 */
function wrapParagraph(paragraph: string, font: string, wrapWidth: number): string[] {
  const lines: string[] = [];
  let rest = paragraph;
  while (rest !== '') {
    if (measureTextWidth(rest, font) <= wrapWidth) {
      lines.push(rest);
      break;
    }
    const end = wrappedLineEndOf(rest, font, wrapWidth);
    lines.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(end).trimStart();
  }
  return lines.length === 0 ? [''] : lines;
}

/**
 * Where the upper line of a wrapped text ends: as far as the width fits, at the space that wraps it, or
 * between the characters of a word wider than the width. A line takes at least one character, so the text
 * always shortens.
 */
function wrappedLineEndOf(text: string, font: string, wrapWidth: number): number {
  const fit = Math.max(1, fittingLengthOf(text, font, wrapWidth));
  if (text[fit] === ' ') {
    return fit;
  }
  const space = text.lastIndexOf(' ', fit - 1);
  return space > 0 ? space : fit;
}

/** How many characters of a text fit the width, each prefix measured whole so the font's own spacing counts. */
function fittingLengthOf(text: string, font: string, wrapWidth: number): number {
  let length = 0;
  while (length < text.length && measureTextWidth(text.slice(0, length + 1), font) <= wrapWidth) {
    length += 1;
  }
  return length;
}

/**
 * The width of the box around the lines, padding included: the wrap width while one is given, the widest
 * line otherwise.
 */
function layoutWidthOf(lines: readonly string[], font: string, look: TextBlockLook): number {
  const textWidth = look.wrapWidth ?? Math.max(...lines.map((line) => measureTextWidth(line, font)));
  return textWidth + look.paddingX * 2;
}

/** Whether a pane point lies inside a box, the box's edges included. */
export function boxHolds(box: TextBlockBox, x: number, y: number): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

/**
 * Writes the lines of a layout into the box whose top left corner is `origin`, in the given colour: each
 * line centred on its own line height, aligned the way the look asks for and inside the block's padding.
 */
export function paintTextBlock(
  ctx: CanvasRenderingContext2D,
  layout: TextBlockLayout,
  look: TextBlockLook,
  origin: PanePoint,
  color: string,
): void {
  ctx.save();
  ctx.font = textFont(look.fontSize, look.bold, look.italic);
  ctx.fillStyle = color;
  ctx.textAlign = look.align;
  ctx.textBaseline = 'middle';
  const x = lineXOf(layout, look, origin);
  const top = origin.y + look.paddingY;
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, x, top + layout.lineHeight * (index + 0.5));
  });
  ctx.restore();
}

/** The x a block's lines are written at: inside the padding at either end of the box, or its middle. */
function lineXOf(layout: TextBlockLayout, look: TextBlockLook, origin: PanePoint): number {
  if (look.align === 'left') {
    return origin.x + look.paddingX;
  }
  if (look.align === 'right') {
    return origin.x + layout.width - look.paddingX;
  }
  return origin.x + layout.width / 2;
}

/** Paints a rounded box, filled where a fill colour is given and outlined where a border colour is. */
export function paintBlockBox(ctx: CanvasRenderingContext2D, box: TextBlockBox, paint: TextBlockBoxPaint): void {
  if (paint.fill === undefined && paint.border === undefined) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, cornerRadiiOf(paint.radius));
  if (paint.fill !== undefined) {
    ctx.fillStyle = paint.fill;
    ctx.fill();
  }
  if (paint.border !== undefined) {
    ctx.strokeStyle = paint.border;
    ctx.lineWidth = paint.borderWidth ?? DEFAULT_BORDER_WIDTH;
    ctx.stroke();
  }
  ctx.restore();
}

/** The radii a round rect takes: one radius for every corner, or the four corners from the top left clockwise. */
function cornerRadiiOf(radius: number | TextBlockCornerRadii): number | number[] {
  return typeof radius === 'number' ? radius : [...radius];
}
