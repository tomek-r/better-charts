import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartDrawingTextLook } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { textLookInputs } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricHandle, GeometricTextBlock } from '../geometry/pointDrawingTool';
import {
  LINE_ICON_FRAME,
  readLineText,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextItalic,
  TEXT_COLOR_INPUT_ID,
  TEXT_INPUT_ID,
} from '../lines/lineSettings';
import { noteAnchorPoint, notePluginOf } from './noteDrawing';
import {
  boxHolds,
  layoutTextBlock,
  paintBlockBox,
  paintTextBlock,
  type TextBlockBox,
  type TextBlockLayout,
} from './textBlock';
import {
  MIN_TEXT_NOTE_WRAP_WIDTH,
  paintTextNoteOutline,
  readTextNoteBoxPaint,
  readTextNoteWrap,
  TEXT_NOTE_BACKGROUND_STYLE_ID,
  TEXT_NOTE_STYLES,
  TEXT_NOTE_WRAP_INPUTS,
  TEXT_NOTE_WRAP_WIDTH_INPUT_ID,
} from './textNoteSettings';

/**
 * The Text tool: one anchor where a text block stands with its top left corner on the point, typed in
 * place. The block, the look the editor shows and the wrap handle live here; the shared note anchor and
 * the rows, readings and outline several text notes share come from `noteDrawing` and `textNoteSettings`.
 */

/** What a text note's block is sized by and what the editor shows while the text is empty. */
const TEXT_NOTE_PLACEHOLDER = 'Add text';

/** How much of a text note's font size the block pads its text with on every side. */
const TEXT_NOTE_PADDING_DIVISOR = 6;

/** The handle id of the grip that sets a wrapped text note's wrap width. */
const WRAP_HANDLE_ID = 'wrapWidth';

/** The part of the editor's own box that stays on the block's corner: its top left end, so the two coincide. */
const EDITOR_ORIGIN: GeometricTextBlock['origin'] = { x: 0, y: 0 };

/** The Inputs tab: the five rows of the text look in the selection blue, then the rows of its wrap. */
const TEXT_NOTE_INPUTS: readonly SettingInputDefinition[] = [
  ...textLookInputs({ color: palette.selection }),
  ...TEXT_NOTE_WRAP_INPUTS,
];

/** The icon: a serif-free T, its bar across the frame and its stem down the middle of it. */
const TEXT_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M 5 6 H 21" />
      <path d="M 13 6 V 21" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Text tool: one anchor at the top left corner of a text block. */
export const textPlugin = notePluginOf({
  id: 'text',
  label: 'Text',
  icon: TEXT_ICON,
  toolbarStyle: {
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: TEXT_NOTE_INPUTS,
  styles: TEXT_NOTE_STYLES,
  paint: paintTextNote,
  hitTest: hitTextNote,
  textBlockOf: textNoteBlockOf,
  isEmptyDrawing: isEmptyTextNote,
  handlesFor: textNoteHandles,
});

/** One text note as its paint, hit test, editor and wrap handle read it: the block it fills and the text in it. */
interface TextNoteLayout {
  readonly box: TextBlockBox;
  readonly layout: TextBlockLayout;
  readonly look: ChartDrawingTextLook;
  readonly text: string;
  /** The padding the block holds around its text on every side, in pane CSS px. */
  readonly padding: number;
}

/**
 * One text note laid out at the point its anchor names, or null while the anchor is off the pane. The
 * paint, the hit test, the editor and the wrap handle all measure here, so the box a press tests is the
 * box that is painted.
 */
function textNoteLayoutOf(context: GeometricDrawingContext): TextNoteLayout | null {
  const corner = noteAnchorPoint(context);
  if (corner === null) {
    return null;
  }
  const settings = context.settings;
  const fontSize = readTextFontSize(settings);
  const padding = textNotePaddingOf(fontSize);
  const wrapWidth = readTextNoteWrap(settings);
  const text = readLineText(settings);
  const look: ChartDrawingTextLook = {
    fontSize,
    bold: readTextBold(settings),
    italic: readTextItalic(settings),
    color: readTextColor(settings),
    paddingX: padding,
    paddingY: padding,
    align: 'left',
    ...(wrapWidth === undefined ? {} : { wrapWidth }),
    placeholder: TEXT_NOTE_PLACEHOLDER,
  };
  // The block is sized by the text it holds, or by the placeholder while it holds none.
  const layout = layoutTextBlock(text === '' ? TEXT_NOTE_PLACEHOLDER : text, look);
  return {
    box: { x: corner.x, y: corner.y, width: layout.width, height: layout.height },
    layout,
    look,
    text,
    padding,
  };
}

/** The padding a text note's block holds around its text at that size, in pane CSS px. */
function textNotePaddingOf(fontSize: number): number {
  return fontSize / TEXT_NOTE_PADDING_DIVISOR;
}

/** Paints one text note: its block, the outline while it is selected or edited, and the text no editor holds. */
function paintTextNote(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const note = textNoteLayoutOf(context);
  if (note === null) {
    return;
  }
  const canvas = target.context;
  paintBlockBox(canvas, note.box, readTextNoteBoxPaint(context.settings));
  paintTextNoteOutline(canvas, note.box, context);
  // The app's editor writes the text while it is open on this drawing, so the drawing paints none of it.
  if (context.editingText === true) {
    return;
  }
  paintTextBlock(canvas, note.layout, note.look, note.box, note.look.color);
}

/** Whether a press selects a text note: inside the block it paints, its edges included. */
function hitTextNote(x: number, y: number, context: GeometricDrawingContext): boolean {
  const note = textNoteLayoutOf(context);
  return note !== null && boxHolds(note.box, x, y);
}

/** The block a press edits: the editor stands on the block's top left corner with the look it paints. */
function textNoteBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const note = textNoteLayoutOf(context);
  if (note === null) {
    return null;
  }
  return {
    box: note.box,
    pivot: { x: note.box.x, y: note.box.y },
    origin: EDITOR_ORIGIN,
    look: note.look,
    text: note.text,
  };
}

/** Whether a text note has nothing written yet, which makes it a draft the app drops. */
function isEmptyTextNote(settings: SettingValues): boolean {
  return readLineText(settings).trim() === '';
}

/**
 * The wrap handle of a wrapped text note, at the middle of the block's right edge: a drag through it sets
 * the wrap width and moves no anchor. A note that does not wrap shows no handle of its own.
 */
function textNoteHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const note = textNoteLayoutOf(context);
  if (note === null || note.look.wrapWidth === undefined) {
    return [];
  }
  return [
    {
      id: WRAP_HANDLE_ID,
      x: note.box.x + note.box.width,
      y: note.box.y + note.box.height / 2,
      shape: 'square',
      onDrag: (startAnchors) => [...startAnchors],
      settingsDrag: (pointer) => ({
        [TEXT_NOTE_WRAP_WIDTH_INPUT_ID]: textNoteWrapWidthAt(pointer.x, note),
      }),
    },
  ];
}

/**
 * The wrap width a pointer at `pointerX` stands for: its distance from the note's point minus the padding
 * on both sides, so the block's right edge stays under the pointer, and never below the narrowest width a
 * note wraps at.
 */
function textNoteWrapWidthAt(pointerX: number, note: TextNoteLayout): number {
  return Math.max(MIN_TEXT_NOTE_WRAP_WIDTH, Math.round(pointerX - note.box.x - 2 * note.padding));
}
