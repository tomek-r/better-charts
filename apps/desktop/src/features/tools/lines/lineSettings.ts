import { palette } from '../../../shared/theme/palette';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  isColorText,
  type SettingInputDefinition,
  type SettingInputEnumOption,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleLine } from '../../chart/engine/settings/settingStyles';
import {
  DEFAULT_TEXT_FONT_SIZE,
  lineStyleDef,
  readLineStyle,
  TEXT_HORIZONTAL_ALIGNMENTS,
  TEXT_VERTICAL_ALIGNMENTS,
  type LineDrawStyle,
  type TextHorizontalAlign,
  type TextVerticalAlign,
} from '../geometry/lineSettingsSchemas';

/**
 * The settings the line drawings share: the ids their toolbar buttons, their inline text editor and their
 * Extend switches read, the style they all paint their line in, and the readers that turn the flattened
 * values into what a painter draws with. One id and one fallback per fact, so a rename is one edit.
 */

/** The style id every line drawing's own line is stored under; the toolbar's colour, width and dash edit it. */
export const LINE_STYLE_ID = 'line';

/** The input ids of the label a line carries, which the toolbar and the inline text editor read. */
export const TEXT_INPUT_ID = 'text';
export const TEXT_COLOR_INPUT_ID = 'textColor';
export const TEXT_FONT_SIZE_INPUT_ID = 'fontSize';
export const TEXT_BOLD_INPUT_ID = 'textBold';
export const TEXT_ITALIC_INPUT_ID = 'textItalic';
export const TEXT_V_ALIGN_INPUT_ID = 'textVAlign';
export const TEXT_H_ALIGN_INPUT_ID = 'textHAlign';
export const TEXT_ORIENTATION_INPUT_ID = 'textOrientation';

/** The input ids the Extend Left and Extend Right switches are stored under. */
export const EXTEND_LEFT_INPUT_ID = 'extendLeft';
export const EXTEND_RIGHT_INPUT_ID = 'extendRight';

/** The input id of the Extend switch that draws a line across every pane of the chart. */
export const EXTEND_INPUT_ID = 'extendLine';

/** The input ids the Price label and Time label switches are stored under. */
export const SHOW_PRICE_INPUT_ID = 'showPrice';
export const SHOW_TIME_INPUT_ID = 'showTime';

/** TradingView's Price label switch: whether the drawing's price is tagged on the price axis. */
export const PRICE_LABEL_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_PRICE_INPUT_ID,
  title: 'Price label',
  defaultValue: true,
};

/** TradingView's Time label switch: whether the drawing's time is tagged on the time axis. */
export const TIME_LABEL_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_TIME_INPUT_ID,
  title: 'Time label',
  defaultValue: true,
};

/** The input ids TradingView's two-point Style options are stored under. */
export const SHOW_MIDDLE_POINT_INPUT_ID = 'showMiddlePoint';
export const SHOW_PRICE_LABELS_INPUT_ID = 'showPriceLabels';
export const LEFT_END_INPUT_ID = 'leftEnd';
export const RIGHT_END_INPUT_ID = 'rightEnd';

/** How one end of a line drawn between two points ends: the line's own tip, or an arrowhead beyond it. */
export type LineEndStyle = 'normal' | 'arrow';

/** The choices a line end offers, as TradingView writes them. */
const LINE_END_CHOICES: readonly SettingInputEnumOption[] = [
  { value: 'normal', title: 'Normal' },
  { value: 'arrow', title: 'Arrow' },
];

/** TradingView's Middle point switch: whether the line's midpoint shows, to drag the whole line by. */
export const MIDDLE_POINT_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_MIDDLE_POINT_INPUT_ID,
  title: 'Middle point',
  defaultValue: false,
};

/** TradingView's Price labels switch: whether each anchor's price is written beside that anchor. */
export const PRICE_LABELS_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: SHOW_PRICE_LABELS_INPUT_ID,
  title: 'Price labels',
  defaultValue: false,
};

/** TradingView's Left end choice: how the line's anchor with the smaller x ends. */
export const LEFT_END_INPUT: SettingInputDefinition = {
  kind: 'enum',
  id: LEFT_END_INPUT_ID,
  title: 'Left end',
  defaultValue: 'normal',
  options: LINE_END_CHOICES,
};

/** TradingView's Right end choice: how the line's anchor with the larger x ends. */
export const RIGHT_END_INPUT: SettingInputDefinition = {
  kind: 'enum',
  id: RIGHT_END_INPUT_ID,
  title: 'Right end',
  defaultValue: 'normal',
  options: LINE_END_CHOICES,
};

/**
 * The Style options of a line's own anchors, in the order TradingView's Style tab lists them: the middle
 * point that moves the whole line, and the price each anchor writes beside itself.
 */
export function twoPointAnchorStyleInputs(): readonly SettingInputDefinition[] {
  return [MIDDLE_POINT_INPUT, PRICE_LABELS_INPUT];
}

/**
 * The Style options a line drawn between two points offers: those of its anchors, then how each of its ends
 * ends, which a line without ends — the trend angle — leaves out.
 */
export function twoPointStyleInputs(): readonly SettingInputDefinition[] {
  return [...twoPointAnchorStyleInputs(), LEFT_END_INPUT, RIGHT_END_INPUT];
}

/** The group title TradingView's Stats options sit under in the drawing's dialog. */
const STATS_GROUP = 'Stats';

/** The input ids TradingView's Stats options are stored under: one per measure, the position, the always-on. */
export const STATS_PRICE_RANGE_INPUT_ID = 'showPriceRange';
export const STATS_PERCENT_RANGE_INPUT_ID = 'showPercentPriceRange';
export const STATS_PIPS_RANGE_INPUT_ID = 'showPipsPriceRange';
export const STATS_BARS_RANGE_INPUT_ID = 'showBarsRange';
export const STATS_DATE_TIME_RANGE_INPUT_ID = 'showDateTimeRange';
export const STATS_DISTANCE_INPUT_ID = 'showDistance';
export const STATS_ANGLE_INPUT_ID = 'showAngle';
export const STATS_POSITION_INPUT_ID = 'statsPosition';
export const ALWAYS_SHOW_STATS_INPUT_ID = 'alwaysShowStats';

/** Where a line's stats card stands beside the line, as TradingView's Stats position names it. */
export type StatsPosition = 'left' | 'center' | 'right';

/** The choices a line's Stats position offers, as TradingView writes them. */
const STATS_POSITION_CHOICES: readonly SettingInputEnumOption[] = [
  { value: 'left', title: 'Left' },
  { value: 'center', title: 'Center' },
  { value: 'right', title: 'Right' },
];

/** One of TradingView's Stats measures: the id its switch is stored under and the title the dialog lists it by. */
export interface StatsMeasure {
  readonly id: string;
  readonly title: string;
}

const PRICE_RANGE_MEASURE: StatsMeasure = { id: STATS_PRICE_RANGE_INPUT_ID, title: 'Price range' };
const PERCENT_RANGE_MEASURE: StatsMeasure = { id: STATS_PERCENT_RANGE_INPUT_ID, title: 'Percent change' };
const PIPS_RANGE_MEASURE: StatsMeasure = { id: STATS_PIPS_RANGE_INPUT_ID, title: 'Change in pips' };
const BARS_RANGE_MEASURE: StatsMeasure = { id: STATS_BARS_RANGE_INPUT_ID, title: 'Bars range' };
const DATE_TIME_RANGE_MEASURE: StatsMeasure = { id: STATS_DATE_TIME_RANGE_INPUT_ID, title: 'Date/time range' };
const DISTANCE_MEASURE: StatsMeasure = { id: STATS_DISTANCE_INPUT_ID, title: 'Distance' };
const ANGLE_MEASURE: StatsMeasure = { id: STATS_ANGLE_INPUT_ID, title: 'Angle' };

/** TradingView's seven Stats measures, in the order its dialog lists them. */
const ALL_STATS_MEASURES: readonly StatsMeasure[] = [
  PRICE_RANGE_MEASURE,
  PERCENT_RANGE_MEASURE,
  PIPS_RANGE_MEASURE,
  BARS_RANGE_MEASURE,
  DATE_TIME_RANGE_MEASURE,
  DISTANCE_MEASURE,
  ANGLE_MEASURE,
];

/**
 * The four measures a trend angle offers, as TradingView's trend angle does: no date/time range, distance or
 * angle, because the angle its line rises at is already written by its own reference arc.
 */
export const TREND_ANGLE_STATS_MEASURES: readonly StatsMeasure[] = [
  PRICE_RANGE_MEASURE,
  PERCENT_RANGE_MEASURE,
  PIPS_RANGE_MEASURE,
  BARS_RANGE_MEASURE,
];

/** Which of TradingView's Stats measures a drawing offers, and the values its Stats options start at. */
export interface StatsInputDefaults {
  /** The measures the drawing's card can show, in TradingView's order; omitted offers all seven. */
  readonly measures?: readonly StatsMeasure[];
  /** The value every offered measure's switch starts at; omitted starts them off, as TradingView does. */
  readonly measureDefault?: boolean;
  /** Which anchor the card stands beside; omitted stands it past the right one. */
  readonly position?: StatsPosition;
  /** Whether the card shows while the drawing is not selected; omitted hides it then. */
  readonly alwaysShown?: boolean;
}

/** One of TradingView's Stats switches: a measure the drawing's card shows. */
function statsSwitchInput({ id, title }: StatsMeasure, defaultValue: boolean): SettingInputDefinition {
  return { kind: 'bool', id, title, defaultValue, group: STATS_GROUP };
}

/** TradingView's Stats position: which anchor the card stands beside. */
function statsPositionInput(defaultValue: StatsPosition): SettingInputDefinition {
  return {
    kind: 'enum',
    id: STATS_POSITION_INPUT_ID,
    title: 'Stats position',
    defaultValue,
    options: STATS_POSITION_CHOICES,
    group: STATS_GROUP,
  };
}

/** TradingView's Always show stats switch: whether the card shows whether or not the drawing is selected. */
function alwaysShowStatsInput(defaultValue: boolean): SettingInputDefinition {
  return {
    kind: 'bool',
    id: ALWAYS_SHOW_STATS_INPUT_ID,
    title: 'Always show stats',
    defaultValue,
    group: STATS_GROUP,
  };
}

/**
 * The Stats options a drawing offers, in the order the dialog lists them: the measures its card can show,
 * where that card stands and whether it shows always. Each tool names the measures it offers and the values
 * they start at, so a tool never copies a definition to change one default.
 */
export function statsInputs(defaults: StatsInputDefaults = {}): readonly SettingInputDefinition[] {
  const measures = defaults.measures ?? ALL_STATS_MEASURES;
  const measureDefault = defaults.measureDefault ?? false;
  return [
    ...measures.map((measure) => statsSwitchInput(measure, measureDefault)),
    statsPositionInput(defaults.position ?? 'right'),
    alwaysShowStatsInput(defaults.alwaysShown ?? false),
  ];
}

/** TradingView's Extend switch: whether the line is drawn across every pane of the chart, not the price pane alone. */
export const EXTEND_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: EXTEND_INPUT_ID,
  title: 'Extend',
  defaultValue: true,
};

/** The ways a line's label reads: turned along a vertical line, or written upright across it. */
export const TEXT_ORIENTATIONS = ['vertical', 'horizontal'] as const;
export type TextOrientation = (typeof TEXT_ORIENTATIONS)[number];

/** TradingView's Text orientation choice: the way a vertical line's label is written. */
export const TEXT_ORIENTATION_INPUT: SettingInputDefinition = {
  kind: 'enum',
  id: TEXT_ORIENTATION_INPUT_ID,
  title: 'Text orientation',
  defaultValue: 'vertical',
  options: [
    { value: 'vertical', title: 'Vertical' },
    { value: 'horizontal', title: 'Horizontal' },
  ],
};

/** The colour every line tool starts with: TradingView's blue, which is the app's selection colour too. */
export const DEFAULT_LINE_COLOR = palette.selection;

/**
 * The size of a horizontal line's label, in pane CSS px: TradingView writes it smaller than the label of
 * a line drawn between two points.
 */
export const HORIZONTAL_TEXT_FONT_SIZE = 12;

/**
 * The frame every line tool's icon is drawn in: a 26×26 box stroked at 1.15 px with round caps and joins, as
 * the rail's other drawing tools are. A plugin spreads it and supplies only the glyph of its own tool.
 */
export const LINE_ICON_FRAME = {
  viewBox: '0 0 26 26',
  strokeWidth: 1.15,
  linecap: 'round',
  linejoin: 'round',
} as const;

/** The width a line tool starts with unless its own tool asks for another one: TradingView's two pixels. */
const DEFAULT_LINE_WIDTH = 2;

/** The `line` style of a line drawing: a solid line in TradingView's blue at the width its tool starts with. */
export function lineStyles(width = DEFAULT_LINE_WIDTH): readonly SettingStyleLine[] {
  return [lineStyleDef(LINE_STYLE_ID, 'Line', { visible: true, color: DEFAULT_LINE_COLOR, width, style: 'solid' })];
}

/**
 * The anchors of one line drawing: as many as its gesture clicks, each holding what its anchor kind
 * carries. A drawing stored without them cannot be painted again, which is what the rule refuses.
 */
export function linePoints(count: number, anchor: ChartDrawingPointRule['anchor']): ChartDrawingPointRule {
  // A price-only line has no time to name, so only the lines that carry one are edited on bar slots.
  return anchor === 'price'
    ? { min: count, max: count, anchor }
    : { min: count, max: count, anchor, timeCoordinate: 'bar' };
}

/** The two time-and-price anchors a line drawn between two points holds. */
export const TWO_POINT_RULE: ChartDrawingPointRule = linePoints(2, 'timePrice');

/** The line one drawing paints with, read from the flattened style values. */
export function readLine(settings: SettingValues): LineDrawStyle {
  return readLineStyle(settings, LINE_STYLE_ID);
}

/** The label a line carries; a value that is not a string reads as no text at all. */
export function readLineText(settings: SettingValues): string {
  const text = settings[TEXT_INPUT_ID];
  return typeof text === 'string' ? text : '';
}

/** The colour a line's label is written in, falling back to the app's text colour. */
export function readTextColor(settings: SettingValues): string {
  const color = settings[TEXT_COLOR_INPUT_ID];
  return isColorText(color) ? color : palette.text;
}

/** The size of a line's label in pane CSS px, which the text inputs resolve before a paint. */
export function readTextFontSize(settings: SettingValues): number {
  const size = settings[TEXT_FONT_SIZE_INPUT_ID];
  return typeof size === 'number' && Number.isFinite(size) ? size : DEFAULT_TEXT_FONT_SIZE;
}

/** Whether the label is written bold; a stored value that is not a boolean reads as off. */
export function readTextBold(settings: SettingValues): boolean {
  return settings[TEXT_BOLD_INPUT_ID] === true;
}

/** Whether the label is written italic; a stored value that is not a boolean reads as off. */
export function readTextItalic(settings: SettingValues): boolean {
  return settings[TEXT_ITALIC_INPUT_ID] === true;
}

/** Where the label sits vertically, with an unreadable value falling back to the middle. */
export function readTextVAlign(settings: SettingValues): TextVerticalAlign {
  const align = settings[TEXT_V_ALIGN_INPUT_ID];
  return isTextVAlign(align) ? align : 'middle';
}

/** Where the label sits horizontally, with an unreadable value falling back to the centre. */
export function readTextHAlign(settings: SettingValues): TextHorizontalAlign {
  const align = settings[TEXT_H_ALIGN_INPUT_ID];
  return isTextHAlign(align) ? align : 'center';
}

/** Whether the value is one of the vertical alignments a label offers. */
function isTextVAlign(value: unknown): value is TextVerticalAlign {
  return TEXT_VERTICAL_ALIGNMENTS.some((align) => align === value);
}

/** Whether the value is one of the horizontal alignments a label offers. */
function isTextHAlign(value: unknown): value is TextHorizontalAlign {
  return TEXT_HORIZONTAL_ALIGNMENTS.some((align) => align === value);
}

/** The way a line's label reads, with an unreadable value falling back to the vertical orientation. */
export function readTextOrientation(settings: SettingValues): TextOrientation {
  const orientation = settings[TEXT_ORIENTATION_INPUT_ID];
  return isTextOrientation(orientation) ? orientation : 'vertical';
}

/** Whether the value is one of the ways a label reads. */
function isTextOrientation(value: unknown): value is TextOrientation {
  return TEXT_ORIENTATIONS.some((orientation) => orientation === value);
}

/** Whether one of the drawing's switches is on; a stored value that is not a boolean reads as off. */
export function readSwitch(settings: SettingValues, inputId: string): boolean {
  return settings[inputId] === true;
}

/** How one end of a line drawn between two points ends; a stored value that is not 'arrow' reads as plain. */
export function readLineEnd(settings: SettingValues, inputId: string): LineEndStyle {
  return settings[inputId] === 'arrow' ? 'arrow' : 'normal';
}

/** Where the line's stats card stands; a stored value that is not one of the three reads as the right anchor. */
export function readStatsPosition(settings: SettingValues): StatsPosition {
  const position = settings[STATS_POSITION_INPUT_ID];
  return isStatsPosition(position) ? position : 'right';
}

/** Whether the value is one of the positions a stats card offers. */
function isStatsPosition(value: unknown): value is StatsPosition {
  return STATS_POSITION_CHOICES.some((choice) => choice.value === value);
}
