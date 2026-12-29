import { darkPalette, palette } from '../../../shared/theme/palette';
import { formatPointPrice } from '../../chart/engine/drawings/drawingRecord';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { paintDrawingText } from '../geometry/drawingText';
import { fillColorDef, readLineStyle, textSettingsInputs } from '../geometry/lineSettingsSchemas';
import type { PanePoint, PaneSegment } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { priceDigitsOf } from '../geometry/priceDigits';
import {
  LINE_ICON_FRAME,
  LINE_STYLE_ID,
  lineStyles,
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../lines/lineSettings';
import {
  LEADER_POINT_COUNT,
  leaderBodyDragAnchorsOf,
  leaderHandlesFor,
  leaderHitTestOf,
  leaderLayoutOf,
  leaderShiftPlacementAnchor,
  paintLeaderMark,
  type LeaderLabelReader,
  type LeaderLayout,
} from './leaderNote';
import { noteAnchorAt, notePluginOf } from './noteDrawing';
import { NOTE_ICON_BOX, NOTE_ICON_DOT, NOTE_ICON_LINE } from './notePlugin';
import { paintBlockBox, paintTextBlock } from './textBlock';
import { readTextNoteLook, type TextNoteFrame, type TextNoteLook } from './textNoteLayout';
import { readTextNoteBoxPaint, TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The Price note tool: a point and a label joined by a line, the label writing the price of the first point
 * with the pane's digits. The label's box, colour and size and the drawing's own text live here; the
 * leader's line, label side, handles, drags and 45 degree snap come from `leaderNote`, and the shared note
 * anchor from `noteDrawing`.
 */

/** The index of the anchor whose price the label writes: the first of the two points. */
const POINT_INDEX = 0;

/** The input ids of the label's own text colour and size rows. */
const LABEL_TEXT_COLOR_INPUT_ID = 'labelTextColor';
const LABEL_SIZE_INPUT_ID = 'labelSize';

/** The label's default text colour and size. */
const LABEL_TEXT_COLOR = darkPalette.textBright;
const LABEL_FONT_SIZE = 12;

/** The drawing's own text default size, in pane CSS px. */
const OWN_TEXT_FONT_SIZE = 14;

/** How far the label pads its price text at either side and above and below, in pane CSS px. */
const LABEL_PADDING_X = 8;
const LABEL_PADDING_Y = 6;

/** The corner radius of the label box, in pane CSS px. */
const LABEL_RADIUS = 4;

/** The width of the line joining the point to its label, in pane CSS px. */
const LINE_WIDTH = 1;

/** The frame the label lays its price out in: its padding, its left alignment and no placeholder. */
const LABEL_FRAME: TextNoteFrame = {
  paddingX: LABEL_PADDING_X,
  paddingY: LABEL_PADDING_Y,
  align: 'left',
  placeholder: '',
};

/** The label's own colour row. */
const LABEL_TEXT_COLOR_INPUT: SettingInputDefinition = {
  kind: 'color',
  id: LABEL_TEXT_COLOR_INPUT_ID,
  title: 'Label Text Color',
  defaultValue: LABEL_TEXT_COLOR,
};

/** The label's own size row, in pane CSS px. */
const LABEL_SIZE_INPUT = settingInput('int', LABEL_SIZE_INPUT_ID, 'Label Size', LABEL_FONT_SIZE);

/** The Inputs tab: the drawing's shared text rows, then the label's own colour and size. */
const PRICE_NOTE_INPUTS: readonly SettingInputDefinition[] = [
  ...textSettingsInputs({
    color: palette.selection,
    fontSize: OWN_TEXT_FONT_SIZE,
    vAlign: 'bottom',
    hAlign: 'center',
  }),
  LABEL_TEXT_COLOR_INPUT,
  LABEL_SIZE_INPUT,
];

/** The Style tab rows: its line, and the label's background and border, all in the selection colour. */
const PRICE_NOTE_STYLES: readonly SettingStyleDefinition[] = [
  ...lineStyles(LINE_WIDTH),
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Label Background', palette.selection, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Label Border', palette.selection, true),
];

/** The icon: the Note icon's dot, line and label box, with a price line inside the box. */
const PRICE_NOTE_ICON: ChartToolIconSpec = {
  node: (
    <>
      {NOTE_ICON_DOT}
      {NOTE_ICON_LINE}
      {NOTE_ICON_BOX}
      <path d="M 11.5 9.5 H 20" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Price note tool: a press for its point and a press for its label, which writes the point's price. */
export const priceNotePlugin = notePluginOf({
  id: 'priceNote',
  label: 'Price note',
  icon: PRICE_NOTE_ICON,
  toolbarStyle: {
    lineStyleId: LINE_STYLE_ID,
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
    textInputId: TEXT_INPUT_ID,
  },
  inputs: PRICE_NOTE_INPUTS,
  styles: PRICE_NOTE_STYLES,
  paint: paintPriceNote,
  hitTest: hitPriceNote,
  priceTagPrices: priceTagPricesOf,
  pointCount: LEADER_POINT_COUNT,
  bodyDragAnchors: dragPriceNoteAnchors,
  shiftPlacementAnchor: leaderShiftPlacementAnchor,
  handlesFor: leaderHandlesFor,
});

/** The look a price note's label reads: its own colour and size, in its frame. */
function labelLookOf(settings: SettingValues): TextNoteLook {
  return readTextNoteLook(labelTextRowsOf(settings), LABEL_FRAME);
}

/**
 * The settings the label's look reads under the shared text row ids: its own colour and size and plain
 * weight, so the drawing's own text rows never reach the label.
 */
function labelTextRowsOf(settings: SettingValues): SettingValues {
  return {
    ...settings,
    [TEXT_COLOR_INPUT_ID]: readLabelTextColor(settings),
    [TEXT_FONT_SIZE_INPUT_ID]: readLabelFontSize(settings),
    [TEXT_BOLD_INPUT_ID]: false,
    [TEXT_ITALIC_INPUT_ID]: false,
  };
}

/** The label's text colour, read from its own row. */
function readLabelTextColor(settings: SettingValues): string {
  const color = settings[LABEL_TEXT_COLOR_INPUT_ID];
  return typeof color === 'string' ? color : darkPalette.textBright;
}

/** The label's font size in pane CSS px, read from its own row. */
function readLabelFontSize(settings: SettingValues): number {
  const size = settings[LABEL_SIZE_INPUT_ID];
  return typeof size === 'number' && Number.isFinite(size) ? size : LABEL_FONT_SIZE;
}

/** The first point's price, the one the note tags on the price axis; none while that anchor is missing. */
function priceTagPricesOf(anchors: readonly GeometricAnchor[]): readonly number[] {
  const timePrice = timePriceOf(anchors[POINT_INDEX]);
  return timePrice === undefined ? [] : [timePrice.price];
}

/**
 * The reader of the label: the first point's price with the pane's digits, and the look the label reads
 * from the settings.
 */
function labelReaderOf(context: GeometricDrawingContext): LeaderLabelReader {
  return (settings) => ({ text: priceTextOf(context), look: labelLookOf(settings) });
}

/** The first point's price with the pane's digits; empty while that anchor is missing, when no layout paints. */
function priceTextOf(context: GeometricDrawingContext): string {
  const anchor = noteAnchorAt(context, POINT_INDEX);
  return anchor === null ? '' : formatPointPrice(anchor.price, priceDigitsOf(context.host));
}

/** One price note measured at the anchors it holds, or null while either of them is off the pane. */
function priceNoteLayoutOf(context: GeometricDrawingContext): LeaderLayout | null {
  return leaderLayoutOf(context, labelReaderOf(context));
}

/** Paints the line joining the two points and the dot on the point, in the line style. */
function paintPriceNoteMark(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  paintLeaderMark(target, context, readLineStyle(context.settings, LINE_STYLE_ID));
}

/** Paints the label's box and its price at the label point, even while the editor holds the drawing's text. */
function paintLeaderLabel(
  canvas: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  leader: LeaderLayout,
): void {
  const boxPaint = { ...readTextNoteBoxPaint(context.settings), radius: LABEL_RADIUS };
  paintBlockBox(canvas, leader.box, boxPaint);
  const look = labelLookOf(context.settings);
  paintTextBlock(canvas, leader.textLayout, look, leader.box, look.color);
}

/** The segment the drawing's own text runs along, from the point to the label. */
function leaderSegmentOf(points: readonly [PanePoint, PanePoint]): PaneSegment {
  const [point, labelPoint] = points;
  return { x1: point.x, y1: point.y, x2: labelPoint.x, y2: labelPoint.y };
}

/** Paints one price note: its line and dot, its label and the drawing's own text along the line. */
function paintPriceNote(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  paintPriceNoteMark(target, context);
  if (context.isPreview) {
    return;
  }
  const leader = priceNoteLayoutOf(context);
  if (leader === null) {
    return;
  }
  paintLeaderLabel(target.context, context, leader);
  paintDrawingText(context, target, leaderSegmentOf(leader.points));
}

/** Whether a press at (x, y) rests on the label's box or within the hit tolerance of the line. */
function hitPriceNote(x: number, y: number, context: GeometricDrawingContext): boolean {
  return leaderHitTestOf(labelReaderOf(context))(x, y, context);
}

/** The anchors a drag starting at (x, y) moves: the label alone on its box, both on the line. */
function dragPriceNoteAnchors(x: number, y: number, context: GeometricDrawingContext): readonly number[] | null {
  return leaderBodyDragAnchorsOf(labelReaderOf(context))(x, y, context);
}
