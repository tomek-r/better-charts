import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { fillColorDef, lineStyleDef, readLineStyle, textLookInputs } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricTextBlock } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME, readLineText, TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../lines/lineSettings';
import {
  LEADER_EDITOR_ORIGIN,
  LEADER_POINT_COUNT,
  leaderBodyDragAnchorsOf,
  leaderHandlesFor,
  leaderHitTestOf,
  leaderLayoutOf,
  leaderShiftPlacementAnchor,
  paintLeaderMark,
  shownLabelTextOf,
  type LeaderLabel,
  type LeaderLayout,
} from './leaderNote';
import { notePluginOf } from './noteDrawing';
import { paintBlockBox, type TextBlockBoxPaint } from './textBlock';
import {
  paintNoteText,
  readTextNoteLook,
  type TextNoteFrame,
  type TextNoteLayout,
  type TextNoteLook,
} from './textNoteLayout';
import { readTextNoteBoxPaint, TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The Note tool: a point and a label joined by a line, the label standing on the side the line leaves the
 * point by and typed in place. The label's box, look and editor live here; the leader's line, label side,
 * handles, drags and 45 degree snap come from `leaderNote`, and the shared note anchor from `noteDrawing`.
 */

/** What a note's label is sized by and what it shows while its text is empty. */
const NOTE_PLACEHOLDER = 'Add text';

/** How far a note's label pads its text at either side, in pane CSS px. */
const NOTE_LABEL_PADDING_X = 8;

/** How far a note's label pads its text above and below, in pane CSS px. */
const NOTE_LABEL_PADDING_Y = 6;

/** The corner radius of a note's label box, in pane CSS px. */
const NOTE_LABEL_RADIUS = 4;

/** The width of the line joining a note's point to its label, in pane CSS px. */
const NOTE_LINE_WIDTH = 1;

/** The style id of the line a note joins its point to its label with. */
const NOTE_LINE_STYLE_ID = 'line';

/** The frame a note's label lays its text out in: its padding, its left alignment and its placeholder, unwrapped. */
const NOTE_LABEL_FRAME: TextNoteFrame = {
  paddingX: NOTE_LABEL_PADDING_X,
  paddingY: NOTE_LABEL_PADDING_Y,
  align: 'left',
  placeholder: NOTE_PLACEHOLDER,
};

/** The Inputs tab: the text row and the four rows of its look, in the palette's text colour at 14 px. */
const NOTE_INPUTS: readonly SettingInputDefinition[] = textLookInputs({ color: palette.text });

/** The Style tab rows of a note: its line in the text colour, a raised background and a strong border, all on. */
const NOTE_STYLES: readonly SettingStyleDefinition[] = [
  lineStyleDef(NOTE_LINE_STYLE_ID, 'Line', {
    visible: true,
    color: palette.text,
    width: NOTE_LINE_WIDTH,
    style: 'solid',
  }),
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', palette.raised, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.borderStrong, true),
];

/** The dot at the lower left of the Note icon, which the Price note icon shares. */
export const NOTE_ICON_DOT = <circle cx="5.5" cy="20.5" r="1.6" />;

/** The line running up from the dot to the label box, which the Price note icon shares. */
export const NOTE_ICON_LINE = <path d="M 5.5 20.5 L 8.5 14" />;

/** The label box across the frame, which the Price note icon shares. */
export const NOTE_ICON_BOX = <rect x="8.5" y="5" width="14.5" height="9" rx="1.5" />;

/** The icon: a dot at the lower left, the line running up from it to a label box across the frame. */
const NOTE_ICON: ChartToolIconSpec = {
  node: (
    <>
      {NOTE_ICON_DOT}
      {NOTE_ICON_LINE}
      {NOTE_ICON_BOX}
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Note tool: a press for its point, a press for its label, and the text typed into that label. */
export const notePlugin = notePluginOf({
  id: 'note',
  label: 'Note',
  icon: NOTE_ICON,
  toolbarStyle: {
    lineStyleId: NOTE_LINE_STYLE_ID,
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: NOTE_INPUTS,
  styles: NOTE_STYLES,
  paint: paintNote,
  hitTest: leaderHitTestOf(noteLabelOf),
  pointCount: LEADER_POINT_COUNT,
  bodyDragAnchors: leaderBodyDragAnchorsOf(noteLabelOf),
  shiftPlacementAnchor: leaderShiftPlacementAnchor,
  handlesFor: leaderHandlesFor,
  textBlockOf: noteBlockOf,
  isEmptyDrawing: isEmptyNote,
});

/** The look a note's label reads from its rows: its text rows, left aligned in its padding, unwrapped. */
function noteLookOf(settings: SettingValues): TextNoteLook {
  return readTextNoteLook(settings, NOTE_LABEL_FRAME);
}

/**
 * The text a note's label holds, its placeholder and the look it is written in, which the box it holds
 * is sized from.
 */
function noteLabelOf(settings: SettingValues): LeaderLabel {
  return { text: readLineText(settings), placeholder: NOTE_PLACEHOLDER, look: noteLookOf(settings) };
}

/**
 * One note measured at the anchors it holds, or null while either of them is off the pane. The paint, the
 * hit test and the editor all measure here, so the label a press tests is the label that is painted.
 */
function noteLayoutOf(context: GeometricDrawingContext): LeaderLayout | null {
  return leaderLayoutOf(context, noteLabelOf);
}

/** The box a note paints behind its label: the shared background and border, round at the label's 4 px. */
function noteBoxPaintOf(settings: SettingValues): TextBlockBoxPaint {
  return { ...readTextNoteBoxPaint(settings), radius: NOTE_LABEL_RADIUS };
}

/** The block a note's label paints: the box it fills, its text laid out in it, its look and the text it shows. */
function noteLabelBlockOf(leader: LeaderLayout, settings: SettingValues): TextNoteLayout {
  return {
    box: leader.box,
    layout: leader.textLayout,
    look: noteLookOf(settings),
    text: shownLabelTextOf(leader.label),
  };
}

/**
 * Paints one note: the line and point dot, and the label's box and text while no editor holds it; a preview
 * paints the mark alone.
 */
function paintNote(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  paintLeaderMark(target, context, readLineStyle(context.settings, NOTE_LINE_STYLE_ID));
  if (context.isPreview) {
    return;
  }
  const leader = noteLayoutOf(context);
  if (leader === null) {
    return;
  }
  const canvas = target.context;
  paintBlockBox(canvas, leader.box, noteBoxPaintOf(context.settings));
  paintNoteText(canvas, context, noteLabelBlockOf(leader, context.settings));
}

/**
 * The block a press edits: the editor stands on the label's point on the side the label stands on, with the
 * look the label paints, so the text is typed into the label in place.
 */
function noteBlockOf(context: GeometricDrawingContext): GeometricTextBlock | null {
  const leader = noteLayoutOf(context);
  if (leader === null) {
    return null;
  }
  return {
    box: leader.box,
    pivot: leader.points[1],
    origin: LEADER_EDITOR_ORIGIN[leader.side],
    look: noteLookOf(context.settings),
    text: leader.label.text,
  };
}

/** Whether a note has nothing written yet, which makes it a draft the app drops. */
function isEmptyNote(settings: SettingValues): boolean {
  return readLineText(settings).trim() === '';
}
