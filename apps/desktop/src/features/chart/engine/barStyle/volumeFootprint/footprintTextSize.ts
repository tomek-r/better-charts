import type { DevicePixelRatios } from '../barBodyWidth';
import type { FootprintCellBox, FootprintColumn, FootprintTextAlign } from './footprintGeometry';

/**
 * The face a footprint text is written in: the regular one of its numbers and its labels, and the bold one its summary
 * box draws its values in, which measures wider than the regular face and so is measured on its own.
 */
export type FootprintTextWeight = 'regular' | 'bold';

/**
 * How wide a text is, in css px, in `weight`'s face of the font the footprint writes in at FOOTPRINT_FONT_SIZE: a
 * measurer that cannot tell the two faces apart may leave the weight out, and a text is then measured as it is regular.
 */
export type FootprintTextWidth = (text: string, weight: FootprintTextWeight) => number;

/** The largest size a bar's numbers are written in, in css px, which every text is measured at. */
export const FOOTPRINT_FONT_SIZE = 14;
/** The height one line of those numbers takes at FOOTPRINT_FONT_SIZE, in css px: a line of the font at that size. */
export const TEXT_LINE_HEIGHT = FOOTPRINT_FONT_SIZE;
/** The room a text keeps from the edge it stands against at FOOTPRINT_FONT_SIZE, in css px. */
export const TEXT_PADDING = 8;
/**
 * The smallest size a bar's numbers are written in, in css px: a bar whose rows hold no line of this size writes no
 * number at all, rather than one too small to read.
 */
export const MIN_FOOTPRINT_FONT_SIZE = 8;
/** The narrowest room a text is ever kept from the edge it stands against, in css px, however small its size. */
const NARROWEST_TEXT_PADDING = 2;

/**
 * What one bar's texts are laid out with: the one size every number of the bar is written in, the screen's ratios,
 * and the seam that measures a text at FOOTPRINT_FONT_SIZE in the weight it is written in, which every smaller size
 * scales.
 */
export interface FootprintTextStyle extends DevicePixelRatios {
  readonly size: number;
  readonly textWidth: FootprintTextWidth;
}

/** One text a bar may write in a column, with the width in device pixels the column lets it use. */
export interface FootprintColumnText {
  readonly text: string;
  readonly width: number;
}

/** How much shorter every length the style writes is at `size` than at FOOTPRINT_FONT_SIZE. */
export function footprintTextScale(size: number): number {
  return size / FOOTPRINT_FONT_SIZE;
}

/** The height one line of the numbers at `size` takes, in css px: a line of the font drawn at that size. */
export function footprintLineHeight(size: number): number {
  return size;
}

/** How far a text at `size` stands from the edge it is aligned on, in css px: TEXT_PADDING at the maximum size. */
export function footprintTextPadding(size: number): number {
  return Math.max(NARROWEST_TEXT_PADDING, TEXT_PADDING * footprintTextScale(size));
}

/**
 * The largest whole css px size from FOOTPRINT_FONT_SIZE down to MIN_FOOTPRINT_FONT_SIZE that a line of it fits a row
 * `rowHeight` css px tall, or null while even the smallest size does not fit.
 */
export function footprintTextSize(rowHeight: number): number | null {
  const wholeHeight = Math.floor(rowHeight);
  if (wholeHeight < MIN_FOOTPRINT_FONT_SIZE) {
    return null;
  }
  return Math.min(FOOTPRINT_FONT_SIZE, wholeHeight);
}

/**
 * The largest whole size a bar's rows hold its numbers at, before its columns narrow it: the largest that fits the
 * shortest of its cells' boxes, `cellHeights` device pixels tall, or null while the bar holds no cell or no row tall
 * enough for the smallest size.
 */
export function footprintBarTextSize(cellHeights: readonly number[], verticalPixelRatio: number): number | null {
  if (cellHeights.length === 0) {
    return null;
  }
  return footprintTextSize(Math.min(...cellHeights) / verticalPixelRatio);
}

/**
 * How wide `text` is at `style`'s size, in css px: the width it measures at the maximum size in `weight`'s face,
 * scaled. A text the media pass draws bold has to be measured bold, or the block it belongs to is centred on a width
 * narrower than the one it is drawn at.
 */
export function footprintTextWidthAt(
  text: string,
  style: FootprintTextStyle,
  weight: FootprintTextWeight = 'regular',
): number {
  return style.textWidth(text, weight) * footprintTextScale(style.size);
}

/** Whether `text`, with the padding it keeps from its edge, fits a box `width` device pixels wide at `style`'s size. */
function footprintTextFitsWidth(text: string, width: number, style: FootprintTextStyle): boolean {
  const room = footprintTextWidthAt(text, style) + footprintTextPadding(style.size);
  return room <= width / style.horizontalPixelRatio;
}

/**
 * Whether `text` fits a box `width` by `height` device pixels while written at `style`'s size: a line of that size no
 * taller than the box's media height, and the text with the padding it keeps from its edge no wider than its media
 * width. The text is measured once at FOOTPRINT_FONT_SIZE, so no canvas is built per size.
 */
export function footprintTextFits(
  box: Pick<FootprintCellBox, 'width' | 'height'>,
  text: string,
  style: FootprintTextStyle,
): boolean {
  if (box.height / style.verticalPixelRatio < footprintLineHeight(style.size)) {
    return false;
  }
  return footprintTextFitsWidth(text, box.width, style);
}

/**
 * The largest whole css px size from `style`'s size down to MIN_FOOTPRINT_FONT_SIZE at which every text fits the
 * width its column lets it use. A text even the smallest size cannot hold is left out at any size, so it is ignored;
 * with no other text the size stays `style`'s own.
 */
export function footprintFittedTextSize(texts: readonly FootprintColumnText[], style: FootprintTextStyle): number {
  const smallest: FootprintTextStyle = { ...style, size: MIN_FOOTPRINT_FONT_SIZE };
  const held = texts.filter(({ text, width }) => footprintTextFitsWidth(text, width, smallest));
  if (held.length === 0) {
    return style.size;
  }
  for (let size = Math.floor(style.size); size > MIN_FOOTPRINT_FONT_SIZE; size -= 1) {
    const atSize: FootprintTextStyle = { ...style, size };
    if (held.every(({ text, width }) => footprintTextFitsWidth(text, width, atSize))) {
      return size;
    }
  }
  return Math.min(MIN_FOOTPRINT_FONT_SIZE, style.size);
}

/**
 * Whether a cell writes its text: whether that text fits its own row's height and the width of the whole column the
 * cell stands in, `columnWidth` device pixels. In Profile a cell's coloured box is only its share of the column, so
 * its number may run past the coloured part onto the column's background and still be written; a number the whole
 * column cannot hold is left out.
 */
export function footprintCellShowsText(
  box: FootprintCellBox,
  columnWidth: number,
  text: string,
  style: FootprintTextStyle,
): boolean {
  return footprintTextFits({ width: columnWidth, height: box.height }, text, style);
}

/** The media x a text of `align` is written at inside `column`, its own padding in from the edge it stands on. */
export function footprintTextX(column: FootprintColumn, align: FootprintTextAlign, style: FootprintTextStyle): number {
  const padding = footprintTextPadding(style.size);
  if (align === 'right') {
    return (column.left + column.width) / style.horizontalPixelRatio - padding;
  }
  return column.left / style.horizontalPixelRatio + padding;
}
