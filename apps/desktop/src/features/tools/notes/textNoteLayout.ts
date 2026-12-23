import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingTextLook } from '../../chart/engine/tools/toolContract';
import type { GeometricDrawingContext, GeometricTextBlock } from '../geometry/pointDrawingTool';
import type { PanePoint } from '../geometry/lineGeometry';
import type { TextHorizontalAlign } from '../geometry/lineSettingsSchemas';
import { readLineText, readTextBold, readTextColor, readTextFontSize, readTextItalic } from '../lines/lineSettings';
import { noteAnchorPoint } from './noteDrawing';
import { layoutTextBlock, paintTextBlock, type TextBlockBox, type TextBlockLayout } from './textBlock';

/**
 * What the text notes share beyond their rows: the look a note reads from its settings, the block it lays
 * its text or its placeholder out in at the corner its anchor stands on, the editor block over that corner
 * and the text painted from it while no editor holds it.
 */

/** The corner of a text note's block its anchor stands on: Text its top left corner, Comment its bottom left tail. */
export type TextNoteCorner = 'topLeft' | 'bottomLeft';

/** A text note's look, with the placeholder its block shows while its text is empty. */
export type TextNoteLook = ChartDrawingTextLook & { readonly placeholder: string };

/**
 * The part of a note's look its own tool sets: its padding, its alignment, the width it wraps at and its
 * placeholder. A frame names a wrap width or a max width, never both.
 */
export interface TextNoteFrame {
  readonly paddingX: number;
  readonly paddingY: number;
  readonly align: TextHorizontalAlign;
  readonly wrapWidth?: number;
  readonly maxWidth?: number;
  readonly placeholder: string;
}

/** One text note as its paint, hit test, editor and handles read it: the block it fills and the text in it. */
export interface TextNoteLayout {
  readonly box: TextBlockBox;
  readonly layout: TextBlockLayout;
  readonly look: TextNoteLook;
  readonly text: string;
}

/**
 * The part of the editor's own box that stays on the note's corner, per corner: its top left end on a top
 * corner and its bottom left end on a bottom one, so the editor and the note's corner coincide.
 */
const EDITOR_ORIGIN: Record<TextNoteCorner, GeometricTextBlock['origin']> = {
  topLeft: { x: 0, y: 0 },
  bottomLeft: { x: 0, y: 1 },
};

/** The look a text note reads from its rows: the text rows every note shares, in the frame its tool gives it. */
export function readTextNoteLook(settings: SettingValues, frame: TextNoteFrame): TextNoteLook {
  return {
    fontSize: readTextFontSize(settings),
    bold: readTextBold(settings),
    italic: readTextItalic(settings),
    color: readTextColor(settings),
    paddingX: frame.paddingX,
    paddingY: frame.paddingY,
    align: frame.align,
    placeholder: frame.placeholder,
    ...wrappedWidthOf(frame),
  };
}

/** The width a note's frame wraps its text at, named the way the frame names it: a wrap or a max width. */
function wrappedWidthOf(frame: TextNoteFrame): Pick<TextNoteLook, 'wrapWidth' | 'maxWidth'> {
  if (frame.maxWidth !== undefined) {
    return { maxWidth: frame.maxWidth };
  }
  return frame.wrapWidth === undefined ? {} : { wrapWidth: frame.wrapWidth };
}

/**
 * One text note laid out at the point its anchor names, or null while the anchor is off the pane. The
 * paint, the hit test, the editor and the handles all measure here, so the box a press tests is the box
 * that is painted.
 */
export function textNoteLayoutOf(
  context: GeometricDrawingContext,
  standing: TextNoteCorner,
  readLook: (settings: SettingValues) => TextNoteLook,
): TextNoteLayout | null {
  const anchor = noteAnchorPoint(context);
  if (anchor === null) {
    return null;
  }
  const text = readLineText(context.settings);
  const look = readLook(context.settings);
  const layout = layoutTextBlock(text === '' ? look.placeholder : text, look);
  return { box: boxAtCorner(anchor, layout, standing), layout, look, text };
}

/** The block a note covers at its anchor point, the corner the two stand on landing on that point. */
function boxAtCorner(anchor: PanePoint, layout: TextBlockLayout, standing: TextNoteCorner): TextBlockBox {
  return {
    x: anchor.x,
    y: anchor.y - cornerReachOf(layout.height, standing),
    width: layout.width,
    height: layout.height,
  };
}

/** How far a note's corner stands below the top of its box: none on a top corner, its height on a bottom one. */
function cornerReachOf(height: number, standing: TextNoteCorner): number {
  return standing === 'topLeft' ? 0 : height;
}

/** The point of a block's box a note's corner stands on: its top left end or its bottom left end. */
function cornerPointOf(box: TextBlockBox, standing: TextNoteCorner): PanePoint {
  return { x: box.x, y: box.y + cornerReachOf(box.height, standing) };
}

/**
 * The block a press edits: the editor stands on the note's own corner with the look it paints, so a note that
 * keeps its bottom edge and grows upwards keeps the editor on its box.
 */
export function textNoteEditorBlock(note: TextNoteLayout, standing: TextNoteCorner): GeometricTextBlock {
  return {
    box: note.box,
    pivot: cornerPointOf(note.box, standing),
    origin: EDITOR_ORIGIN[standing],
    look: note.look,
    text: note.text,
  };
}

/** Writes the text of a note onto its block, unless the app's editor holds that text while it is open on it. */
export function paintNoteText(
  canvas: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  note: TextNoteLayout,
): void {
  if (context.editingText === true) {
    return;
  }
  paintTextBlock(canvas, note.layout, note.look, note.box, note.look.color);
}
