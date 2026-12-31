import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { darkPalette, palette } from '../../../shared/theme/palette';
import {
  isColorText,
  isFiniteInteger,
  settingInput,
  type SettingInputBool,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLine } from '../../chart/engine/settings/settingStyles';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  TEXT_FONT_SIZE_OPTIONS,
  textSettingsInputs,
  type FillDrawStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import {
  showBarsRange,
  showDateTimeRange,
  showPercentRange,
  showPriceRange,
  showTicksRange,
  showVolume,
} from './rangeMeasures';

/**
 * The rows the three range measurers share: the Style tab that paints their line, their band and their label's
 * box, and the Inputs tab that names the label, switches each measure on and off, and adds the text the drawing
 * itself carries. A range reads them back through the readers below, so one dash, colour and size rule holds
 * for every measurer instead of being copied into each tool.
 */

/** The style row a range's borders and arrows are painted in, which the toolbar's line buttons edit. */
export const RANGE_LINE_STYLE_ID = 'line';

/** The style row the band between a range's borders is filled in, which the toolbar's fill button edits. */
export const RANGE_BACKGROUND_STYLE_ID = 'background';

/** The style row the box a range writes its measures in is filled in. */
const RANGE_LABEL_BACKGROUND_STYLE_ID = 'labelBackground';

/** The style row of the outline a range measuring both axes may draw around its box. */
const RANGE_BORDER_STYLE_ID = 'border';

/** The input row of the colour a range writes its measures in. */
const LABEL_COLOR_INPUT_ID = 'labelColor';

/** The input row of the size a range writes its measures at. */
const LABEL_FONT_SIZE_INPUT_ID = 'labelFontSize';

/** The width a range's borders and arrows are drawn at, in pane CSS px. */
const RANGE_LINE_WIDTH = 2;

/** The width the optional outline of a both-axis range is drawn at, in pane CSS px. */
const RANGE_BORDER_WIDTH = 1;

/** The alpha a range's band is shaded at, as a percent of the selection blue: the bars read through it. */
const BAND_OPACITY_PERCENT = 15;

/** The size a range writes its measures at, in pane CSS px: one of the steps the quick-style menu offers. */
const LABEL_FONT_SIZE = 12;

/** One measure a range's card may list: the setting id its switch is stored under and the title it is listed by. */
export interface RangeMeasure {
  readonly id: string;
  readonly title: string;
}

/** The measures a price range shows: how far the price moved, and the same move in percent and in ticks. */
export const PRICE_RANGE_MEASURES: readonly RangeMeasure[] = [
  { id: showPriceRange, title: 'Price change' },
  { id: showPercentRange, title: 'Percent change' },
  { id: showTicksRange, title: 'Ticks' },
];

/** The measures a date range shows: the bars and the time it spans, then the tick volume of those bars. */
export const DATE_RANGE_MEASURES: readonly RangeMeasure[] = [
  { id: showBarsRange, title: 'Bars' },
  { id: showDateTimeRange, title: 'Date and time' },
  { id: showVolume, title: 'Volume' },
];

/** The colour a range's band is shaded in: the selection blue at a low alpha. */
const BAND_COLOR = withOpacityPercent(palette.selection, BAND_OPACITY_PERCENT);

/**
 * The range's line row: the one the toolbar's colour, width and dash buttons edit. It carries no checkbox, as
 * a range without its line would have nothing left to read, so a stored `visible` slot never hides it.
 */
const RANGE_LINE_STYLE: SettingStyleLine = {
  ...lineStyleDef(RANGE_LINE_STYLE_ID, 'Line', {
    visible: true,
    color: palette.selection,
    width: RANGE_LINE_WIDTH,
    style: 'solid',
  }),
  alwaysVisible: true,
};

/** The Style tab every range shares: its line, the band between its borders and the box behind its measures. */
export function rangeStyleRows(): readonly SettingStyleDefinition[] {
  return [
    RANGE_LINE_STYLE,
    fillColorDef(RANGE_BACKGROUND_STYLE_ID, 'Background', BAND_COLOR),
    fillColorDef(RANGE_LABEL_BACKGROUND_STYLE_ID, 'Label background', palette.panel),
  ];
}

/** The border row a both-axis range adds to its Style tab: off until the user asks for an outline. */
export function rangeBorderStyleRow(): SettingStyleLine {
  return lineStyleDef(RANGE_BORDER_STYLE_ID, 'Border', {
    visible: false,
    color: palette.selection,
    width: RANGE_BORDER_WIDTH,
    style: 'solid',
  });
}

/**
 * The Inputs tab of one range: the colour and size its label is written in, one switch per measure the tool
 * shows, the switches that reach the range past its anchors, and the text the drawing itself carries.
 */
export function rangeInputs(
  measures: readonly RangeMeasure[],
  extensions: readonly SettingInputBool[],
): SettingInputDefinition[] {
  return [
    { kind: 'color', id: LABEL_COLOR_INPUT_ID, title: 'Label color', defaultValue: darkPalette.textBright },
    fontSizeInput(),
    ...measures.map(measureInputOf),
    ...extensions,
    ...textSettingsInputs({ color: palette.selection, fontSize: LABEL_FONT_SIZE }),
  ];
}

/** The label's size row, offering the steps every drawing's text can take. */
function fontSizeInput(): SettingInputDefinition {
  return settingInput('int', LABEL_FONT_SIZE_INPUT_ID, 'Label font size', LABEL_FONT_SIZE, {
    options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
  });
}

/** One measure's switch: on, so a freshly placed range reads every measure its tool offers. */
function measureInputOf({ id, title }: RangeMeasure): SettingInputBool {
  return { kind: 'bool', id, title, defaultValue: true };
}

/**
 * The range's own line as its painter reads it, drawn whatever the stored `visible` slot says: the row offers
 * no checkbox, so a drawing saved while it had one still paints its borders and arrows.
 */
export function readRangeLineStyle(settings: SettingValues): LineDrawStyle {
  return { ...readLineStyle(settings, RANGE_LINE_STYLE_ID), visible: true };
}

/** The band a range fills between its borders, and whether its own checkbox shows it. */
export function readRangeBackgroundStyle(settings: SettingValues): FillDrawStyle {
  return readFillStyle(settings, RANGE_BACKGROUND_STYLE_ID);
}

/** The box a range writes its measures in, and whether its own checkbox shows it. */
export function readRangeLabelBackgroundStyle(settings: SettingValues): FillDrawStyle {
  return readFillStyle(settings, RANGE_LABEL_BACKGROUND_STYLE_ID);
}

/** The outline a both-axis range draws around its box, hidden while its row is off. */
export function readRangeBorderStyle(settings: SettingValues): LineDrawStyle {
  return readLineStyle(settings, RANGE_BORDER_STYLE_ID);
}

/** The colour a range writes its measures in: the dark theme's bright text while the stored colour cannot be read. */
export function readLabelColor(settings: SettingValues): string {
  const color = settings[LABEL_COLOR_INPUT_ID];
  return isColorText(color) ? color : darkPalette.textBright;
}

/** The size a range writes its measures at, falling back to the offered default on a size it cannot read. */
export function readLabelFontSize(settings: SettingValues): number {
  const size = settings[LABEL_FONT_SIZE_INPUT_ID];
  return isFiniteInteger(size) ? size : LABEL_FONT_SIZE;
}
