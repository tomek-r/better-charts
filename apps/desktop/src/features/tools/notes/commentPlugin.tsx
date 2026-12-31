// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { fillColorDef, textLookInputs } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricTextBlock } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME, readTextFontSize, TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../lines/lineSettings';
import { notePluginOf } from './noteDrawing';
import {
  boxHolds,
  paintBlockBox,
  TEXT_LINE_HEIGHT,
  type TextBlockBoxPaint,
  type TextBlockCornerRadii,
} from './textBlock';
import {
  paintNoteText,
  readTextNoteLook,
  textNoteEditorBlock,
  textNoteLayoutOf,
  type TextNoteCorner,
  type TextNoteLayout,
  type TextNoteLook,
} from './textNoteLayout';
import { readTextNoteBoxPaint, TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';
// jscpd:ignore-end

/**
 * The Comment tool: a speech bubble whose bottom left corner, the corner its tail stands on, is its one
 * anchor, typed in place. The bubble, its placeholder and the way it is painted live here; the look and the
 * editor block it shares with Text come from `textNoteLayout`.
 */

/** What a comment's bubble is sized by and what it shows while its text is empty. */
const COMMENT_PLACEHOLDER = 'Comment';

/** The text size a comment starts at, in pane CSS px. */
const COMMENT_FONT_SIZE = 16;

/** How much padding a comment's bubble holds at either side of its text, in pane CSS px. */
const COMMENT_PADDING_X = 12;

/** How many font sizes of padding a comment's bubble holds above and below its text. */
const COMMENT_PADDING_Y_DIVISOR = 1.3;

/** How thick a comment's border is, in pane CSS px. */
const COMMENT_BORDER_WIDTH = 2;

/** The corner radius of the bubble's bottom left corner, where the tail stands, in pane CSS px. */
const COMMENT_TAIL_CORNER_RADIUS = 2;

/** The corner of its bubble a comment's anchor stands on: its bottom left, the tail corner. */
const COMMENT_STANDING_CORNER: TextNoteCorner = 'bottomLeft';

/** The Inputs tab: the text row and the four rows of its look, in bright text at 16 px. */
const COMMENT_INPUTS: readonly SettingInputDefinition[] = textLookInputs({
  color: palette.textBright,
  fontSize: COMMENT_FONT_SIZE,
});

/** The Style tab rows of a comment: a selection-blue background and a selection-blue border, both on. */
const COMMENT_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', palette.selection, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.selection, true),
];

/** The icon: a speech bubble across the frame, its tail falling from its bottom left corner. */
const COMMENT_ICON: ChartToolIconSpec = {
  node: <path d="M 8 5 H 19 A 3 3 0 0 1 22 8 V 15 A 3 3 0 0 1 19 18 H 10 L 5 22 V 8 A 3 3 0 0 1 8 5 Z" />,
  ...LINE_ICON_FRAME,
};

/** The Comment tool: one anchor at the bottom left corner of a speech bubble. */
export const commentPlugin = notePluginOf({
  id: 'comment',
  label: 'Comment',
  icon: COMMENT_ICON,
  toolbarStyle: {
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: COMMENT_INPUTS,
  styles: COMMENT_STYLES,
  paint: paintComment,
  hitTest: hitComment,
  textBlockOf: commentBlockOf,
});

/** The look of a comment: its text rows, centred in its padding, unwrapped. */
function commentLookOf(settings: SettingValues): TextNoteLook {
  return readTextNoteLook(settings, {
    paddingX: COMMENT_PADDING_X,
    paddingY: commentPaddingYOf(readTextFontSize(settings)),
    align: 'center',
    placeholder: COMMENT_PLACEHOLDER,
  });
}

/** The padding a comment's bubble holds above and below its text at that size, in pane CSS px. */
function commentPaddingYOf(fontSize: number): number {
  return fontSize / COMMENT_PADDING_Y_DIVISOR;
}

/**
 * One comment laid out at the point its anchor names, or null while the anchor is off the pane. The paint,
 * the hit test and the editor all measure here, so the bubble a press tests is the bubble that is painted.
 */
function commentLayoutOf(context: GeometricDrawingContext): TextNoteLayout | null {
  return textNoteLayoutOf(context, COMMENT_STANDING_CORNER, commentLookOf);
}

/** The corners of a comment's bubble: half a one-line bubble's height on each rounded corner, 2 at the tail. */
function commentCornerRadii(fontSize: number): TextBlockCornerRadii {
  const oneLineHeight = fontSize * TEXT_LINE_HEIGHT + 2 * commentPaddingYOf(fontSize);
  const rounded = oneLineHeight / 2;
  return [rounded, rounded, rounded, COMMENT_TAIL_CORNER_RADIUS];
}

/** The bubble a comment paints: its background and border while their rows are on, 2 px thick above the tail. */
function readCommentBoxPaint(settings: SettingValues): TextBlockBoxPaint {
  const paint = readTextNoteBoxPaint(settings);
  return {
    ...paint,
    radius: commentCornerRadii(readTextFontSize(settings)),
    ...(paint.border === undefined ? {} : { borderWidth: COMMENT_BORDER_WIDTH }),
  };
}

/** Paints one comment: its bubble, and the text no editor holds. */
function paintComment(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const note = commentLayoutOf(context);
  if (note === null) {
    return;
  }
  const canvas = target.context;
  paintBlockBox(canvas, note.box, readCommentBoxPaint(context.settings));
  paintNoteText(canvas, context, note);
}

/** Whether a press selects a comment: inside the bubble it paints, its edges included. */
function hitComment(x: number, y: number, context: GeometricDrawingContext): boolean {
  const note = commentLayoutOf(context);
  return note !== null && boxHolds(note.box, x, y);
}

/** The block a press edits: the editor stands on the bubble's tail corner with the look it paints. */
function commentBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const note = commentLayoutOf(context);
  return note === null ? null : textNoteEditorBlock(note, COMMENT_STANDING_CORNER);
}
