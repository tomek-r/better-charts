import type { LineDashKind } from '../../../shared/canvas/dashPatterns';
import { isColorText, type SettingValues } from '../../chart/engine/settings/settingInputs';
import {
  settingStyleKey,
  type SettingStyleChoice,
  type SettingStyleChoiceOption,
  type SettingStyleDefinition,
  type SettingStyleLevel,
} from '../../chart/engine/settings/settingStyles';
import {
  fillColorDef,
  LEVELS_LINE_STYLE_ID,
  LEVELS_WIDTH_ID,
  levelStyleDef,
  lineStyleDef,
  readLineStyle,
  TEXT_FONT_SIZE_OPTIONS,
  TEXT_HORIZONTAL_ALIGNMENTS,
  TEXT_VERTICAL_ALIGNMENTS,
  type LineDrawStyle,
  type TextHorizontalAlign,
  type TextVerticalAlign,
} from '../geometry/lineSettingsSchemas';

/**
 * The style rows the Fibonacci level tools share — the trend line, the twenty-four levels, the stroke
 * those levels paint, the band colour and the labels — and the reader that turns their stored values
 * into what a painter needs. Every Fibonacci tool composes the groups below instead of declaring its own.
 */

/** The ratio a level's label prints: its own fraction, or that fraction as a percentage. */
export type FibLevelsFormat = 'values' | 'percents';

/** One Fibonacci level as a painter draws it: the row it comes from, the ratio it sits at, its colour and text. */
export interface FibLevel {
  id: string;
  value: number;
  color: string;
  text: string;
}

/** What a level's text is, where along the line it sits and how it is aligned vertically. */
export interface FibLevelTextSettings {
  showText: boolean;
  hAlign: TextHorizontalAlign;
  vAlign: TextVerticalAlign;
}

/** What a level's label prints, how it is aligned and how large it is drawn, and whether it is written at all. */
export interface FibLabelSettings {
  showLabels: boolean;
  showPrices: boolean;
  showLevels: boolean;
  format: FibLevelsFormat;
  hAlign: TextHorizontalAlign;
  vAlign: TextVerticalAlign;
  fontSize: number;
}

/** Everything a Fibonacci level tool paints, read from its stored style values. */
export interface FibLevelSettings {
  trendLine: LineDrawStyle;
  levels: readonly FibLevel[];
  stroke: { width: number; style: LineDashKind };
  bandOpacityPercent: number;
  labels: FibLabelSettings;
  levelText: FibLevelTextSettings;
}

// The stored key of every row this module reads back, so a row id is spelled once.
export const FIB_TREND_LINE_ID = 'trendline';
const USE_ONE_COLOR_ID = 'useOneColor';
const BACKGROUND_ID = 'background';
const SHOW_PRICES_ID = 'showPrices';
const SHOW_LEVELS_ID = 'showLevels';
const LEVELS_FORMAT_ID = 'levelsFormat';
const LABELS_ID = 'labels';
const LABELS_H_ALIGN_ID = 'labelsHAlign';
const LABELS_V_ALIGN_ID = 'labelsVAlign';
const LABELS_FONT_SIZE_ID = 'labelsFontSize';
/** The stored key under which each level row keeps its own text. */
const LEVEL_TEXT_SETTING_ID = 'text';

/** The step a level row moves its value by. A level row is unbounded, so negative levels are allowed. */
const LEVEL_VALUE_STEP = 0.001;

/**
 * What one level row starts with: the ratio its line sits at, its colour, whether it is shown and, for a
 * tool whose levels each carry a stroke of their own, the thickness and the dash pattern that stroke starts at.
 */
interface FibLevelRowSharedDefaults {
  readonly value: number;
  readonly color: string;
  readonly visible: boolean;
  readonly text?: string;
}

/**
 * The stroke a row draws when it carries one of its own: its thickness and its dash pattern, together. A
 * row without a stroke declares neither key, so a thickness without a dash pattern is not a row.
 */
type FibLevelRowStrokeDefaults =
  { readonly width: number; readonly style: LineDashKind } | { readonly width?: undefined; readonly style?: undefined };

/**
 * One Fib level row: the ratio its line sits at, its colour and whether it is shown, plus the thickness
 * and the dash pattern of a stroke of its own when the row draws one.
 */
export type FibLevelRow = FibLevelRowSharedDefaults & FibLevelRowStrokeDefaults;

/**
 * The twenty-four levels every Fibonacci tool offers, in the order the Style tab lists them: the seven
 * retracements below 1, the extensions above it, and the levels that start out hidden among them.
 */
const FIB_LEVEL_ROWS: readonly FibLevelRow[] = [
  { value: 0, color: '#808080', visible: true },
  { value: 0.236, color: '#f23645', visible: true },
  { value: 0.382, color: '#ff9800', visible: true },
  { value: 0.5, color: '#4caf50', visible: true },
  { value: 0.618, color: '#089981', visible: true },
  { value: 0.786, color: '#00bcd4', visible: true },
  { value: 1, color: '#808080', visible: true },
  { value: 1.272, color: '#ff9800', visible: false },
  { value: 1.414, color: '#f23645', visible: false },
  { value: 1.618, color: '#2962ff', visible: true },
  { value: 2, color: '#089981', visible: false },
  { value: 2.272, color: '#ff9800', visible: false },
  { value: 2.414, color: '#4caf50', visible: false },
  { value: 2.618, color: '#f23645', visible: true },
  { value: 3, color: '#00bcd4', visible: false },
  { value: 3.272, color: '#808080', visible: false },
  { value: 3.414, color: '#2962ff', visible: false },
  { value: 3.618, color: '#9c27b0', visible: true },
  { value: 4, color: '#f23645', visible: false },
  { value: 4.236, color: '#e91e63', visible: true },
  { value: 4.272, color: '#9c27b0', visible: false },
  { value: 4.414, color: '#e91e63', visible: false },
  { value: 4.618, color: '#ff9800', visible: false },
  { value: 4.764, color: '#089981', visible: false },
];

/** The level rows a tool's Style tab lists: a checkbox, the ratio its line sits at, its colour and its stroke. */
export function fibLevelStyleRows(rows: readonly FibLevelRow[]): readonly SettingStyleLevel[] {
  return rows.map((row, index) =>
    levelStyleDef(`level${index + 1}`, `Level ${row.value}`, row, { step: LEVEL_VALUE_STEP }),
  );
}

/** The `level1` to `level24` rows every level tool offers. */
export const FIB_LEVEL_STYLES: readonly SettingStyleLevel[] = fibLevelStyleRows(FIB_LEVEL_ROWS);

/** A level's text starts empty, so a text row draws nothing until the user writes it. */
const EMPTY_LEVEL_TEXT = '';

/** The twenty-four level rows of the tools whose levels each carry text of their own. */
const FIB_TEXT_LEVEL_ROWS: readonly FibLevelRow[] = FIB_LEVEL_ROWS.map((row) => ({
  ...row,
  text: EMPTY_LEVEL_TEXT,
}));

/** The `level1` to `level24` rows of a tool whose levels each carry text of their own. */
export const FIB_TEXT_LEVEL_STYLES: readonly SettingStyleLevel[] = fibLevelStyleRows(FIB_TEXT_LEVEL_ROWS);

/** The stored ids of the rows that decide a level's own text and how it is placed. */
const SHOW_TEXT_ID = 'showText';
const TEXT_H_ALIGN_ID = 'textHAlign';
const TEXT_V_ALIGN_ID = 'textVAlign';

/** What a level's text starts as: shown, centred on its line and middle aligned. */
export const FIB_LEVEL_TEXT_DEFAULTS: FibLevelTextSettings = {
  showText: true,
  hAlign: 'center',
  vAlign: 'middle',
};

/** The horizontal alignment choices a level's label and its own text both offer. */
const HORIZONTAL_ALIGN_OPTIONS: readonly SettingStyleChoiceOption[] = TEXT_HORIZONTAL_ALIGNMENTS.map((align) => ({
  value: align,
  title: choiceTitle(align),
}));

/** The vertical alignment choices a level's label and its own text both offer. */
const VERTICAL_ALIGN_OPTIONS: readonly SettingStyleChoiceOption[] = TEXT_VERTICAL_ALIGNMENTS.map((align) => ({
  value: align,
  title: choiceTitle(align),
}));

/** The rows that decide whether a level writes its own text, where it sits and how it aligns. */
export const FIB_LEVEL_TEXT_STYLES: readonly SettingStyleDefinition[] = [
  {
    kind: 'toggle',
    id: SHOW_TEXT_ID,
    title: 'Text',
    defaults: { visible: FIB_LEVEL_TEXT_DEFAULTS.showText },
  },
  {
    kind: 'choice',
    id: TEXT_H_ALIGN_ID,
    title: 'Text position',
    defaultValue: FIB_LEVEL_TEXT_DEFAULTS.hAlign,
    options: HORIZONTAL_ALIGN_OPTIONS,
  },
  {
    kind: 'choice',
    id: TEXT_V_ALIGN_ID,
    title: 'Text alignment',
    defaultValue: FIB_LEVEL_TEXT_DEFAULTS.vAlign,
    options: VERTICAL_ALIGN_OPTIONS,
  },
];

/** The colour and the dash pattern every Fibonacci trend line draws in. */
const TREND_LINE_COLOR = '#808080';
const TREND_LINE_DASH: LineDashKind = 'dashed';

/** The thickness the level tools' trend line starts at, in pane CSS px. */
const DEFAULT_TREND_LINE_WIDTH = 2;

/** The trend line a level tool starts with, in the thickness and dash pattern the tool declares, in CSS px. */
export function fibTrendLineStyle(width: number, style: LineDashKind = TREND_LINE_DASH): SettingStyleDefinition {
  return lineStyleDef(FIB_TREND_LINE_ID, 'Trend line', {
    visible: true,
    color: TREND_LINE_COLOR,
    width,
    style,
  });
}

/** The line the levels of the level tools are measured from. */
export const FIB_TREND_LINE_STYLE: SettingStyleDefinition = fibTrendLineStyle(DEFAULT_TREND_LINE_WIDTH);

/** The thicknesses the shared level stroke offers, in pane CSS px, as the choice stores them. */
const LEVEL_WIDTH_CHOICES = ['1', '2', '3', '4'] as const;
type LevelWidthChoice = (typeof LEVEL_WIDTH_CHOICES)[number];
const DEFAULT_LEVEL_WIDTH_CHOICE: LevelWidthChoice = '2';

/** The dash patterns the shared level stroke offers, and the one it starts at. */
const LEVEL_LINE_STYLES: readonly LineDashKind[] = ['solid', 'dashed', 'dotted'];
const DEFAULT_LEVEL_LINE_STYLE: LineDashKind = 'solid';

/** The stroke a level whose own row carries its width and dash pattern starts with: two px, solid. */
export const FIB_LEVEL_STROKE_DEFAULTS = {
  width: Number(DEFAULT_LEVEL_WIDTH_CHOICE),
  style: DEFAULT_LEVEL_LINE_STYLE,
} as const;

/** The stroke every level shares: how thick it is, and how it is dashed. */
export const FIB_LEVEL_STROKE_STYLES: readonly SettingStyleChoice[] = [
  {
    kind: 'choice',
    id: LEVELS_WIDTH_ID,
    title: 'Levels thickness',
    defaultValue: DEFAULT_LEVEL_WIDTH_CHOICE,
    options: LEVEL_WIDTH_CHOICES.map((width) => ({ value: width, title: `${width}px` })),
  },
  {
    kind: 'choice',
    id: LEVELS_LINE_STYLE_ID,
    title: 'Levels line style',
    defaultValue: DEFAULT_LEVEL_LINE_STYLE,
    options: LEVEL_LINE_STYLES.map((style) => ({ value: style, title: choiceTitle(style) })),
  },
];

/** The whole percent the band between two levels starts at, and the range it may sit in. */
const DEFAULT_BAND_OPACITY_PERCENT = 20;
const BAND_OPACITY_MIN_PERCENT = 0;
const BAND_OPACITY_MAX_PERCENT = 100;

/** The band between two levels as a tool starts it: whether it is shown, and how solidly it is shaded. */
export interface FibBackgroundDefaults {
  readonly visible: boolean;
  readonly opacity: number;
}

/** The band between two neighbouring levels, shaded a fifth strong. */
export const FIB_BACKGROUND_DEFAULTS: FibBackgroundDefaults = {
  visible: true,
  opacity: DEFAULT_BAND_OPACITY_PERCENT,
};

/** The row that shows the band between neighbouring levels and picks how solidly it is shaded. */
export function fibBackgroundStyle(defaults: FibBackgroundDefaults): SettingStyleDefinition {
  return { kind: 'opacity', id: BACKGROUND_ID, title: 'Background', defaults: { ...defaults } };
}

/** One colour for the trend line and every level instead of one per level, and the band painted between them. */
export const FIB_COLOR_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(USE_ONE_COLOR_ID, 'Use one color', '#2962ff', false),
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
];

/** The decimals a level's ratio is printed with: the fraction keeps three, its percent keeps two. */
const LEVEL_VALUE_DECIMALS = 3;
const PERCENT_SCALE = 100;
const PERCENT_DECIMALS = 2;

/** The choices the level labels offer: the fraction or its percent, and the sizes the label choice offers. */
const LEVELS_FORMATS: readonly FibLevelsFormat[] = ['values', 'percents'];
const FONT_SIZE_CHOICES: readonly string[] = TEXT_FONT_SIZE_OPTIONS.map((size) => String(size));

/** The size a level's label starts at, in pane CSS px. */
const DEFAULT_LABELS_FONT_SIZE = 12;

/** Whether a tool writes its labels at all until its Labels switch is turned off. */
const LABELS_SHOWN_DEFAULT = true;

/** The label rows as the level tools start them: both parts shown, as plain ratios, left of the line and middle. */
export const FIB_LABEL_DEFAULTS: FibLabelSettings = {
  showLabels: LABELS_SHOWN_DEFAULT,
  showPrices: true,
  showLevels: true,
  format: 'values',
  hAlign: 'left',
  vAlign: 'middle',
  fontSize: DEFAULT_LABELS_FONT_SIZE,
};

/** The labels a time level writes: its coefficient just right of the line, at the pane's bottom edge. */
export const FIB_TIME_LABEL_DEFAULTS: FibLabelSettings = {
  ...FIB_LABEL_DEFAULTS,
  hAlign: 'right',
  vAlign: 'bottom',
};

/** What a tool declares about the rows that place its level labels. */
export type FibLabelPlacementDefaults = Pick<FibLabelSettings, 'hAlign' | 'vAlign' | 'fontSize'>;

/** The rows that pick what a level's label prints: its price, its ratio and the format the ratio is written in. */
export function fibLabelContentStyles(defaults: FibLabelSettings): readonly SettingStyleDefinition[] {
  return [
    { kind: 'toggle', id: SHOW_PRICES_ID, title: 'Prices', defaults: { visible: defaults.showPrices } },
    { kind: 'toggle', id: SHOW_LEVELS_ID, title: 'Levels', defaults: { visible: defaults.showLevels } },
    {
      kind: 'choice',
      id: LEVELS_FORMAT_ID,
      title: 'Levels format',
      defaultValue: defaults.format,
      options: LEVELS_FORMATS.map((format) => ({ value: format, title: choiceTitle(format) })),
    },
  ];
}

/** The rows that pick where a level's label sits against its line and how large it is drawn. */
export function fibLabelPlacementStyles(defaults: FibLabelPlacementDefaults): readonly SettingStyleDefinition[] {
  return [
    {
      kind: 'choice',
      id: LABELS_H_ALIGN_ID,
      title: 'Labels position',
      defaultValue: defaults.hAlign,
      options: HORIZONTAL_ALIGN_OPTIONS,
    },
    {
      kind: 'choice',
      id: LABELS_V_ALIGN_ID,
      title: 'Labels alignment',
      defaultValue: defaults.vAlign,
      options: VERTICAL_ALIGN_OPTIONS,
    },
    {
      kind: 'choice',
      id: LABELS_FONT_SIZE_ID,
      title: 'Font size',
      defaultValue: String(defaults.fontSize),
      options: FONT_SIZE_CHOICES.map((size) => ({ value: size, title: `${size}px` })),
    },
  ];
}

/** The switch that shows the labels a tool writes: off, they write no text and a centred one cuts no line. */
const FIB_LABEL_SWITCH_STYLE: SettingStyleDefinition = {
  kind: 'toggle',
  id: LABELS_ID,
  title: 'Labels',
  defaults: { visible: LABELS_SHOWN_DEFAULT },
};

/**
 * The label rows a time tool lists: the switch that shows its labels, then where each label sits against
 * its line and how large it is drawn.
 */
export function fibTimeLabelStyles(): readonly SettingStyleDefinition[] {
  return [FIB_LABEL_SWITCH_STYLE, ...fibLabelPlacementStyles(FIB_TIME_LABEL_DEFAULTS)];
}

/** What every level label prints, how it is aligned and how large it is drawn. */
export const FIB_LABEL_STYLES: readonly SettingStyleDefinition[] = [
  ...fibLabelContentStyles(FIB_LABEL_DEFAULTS),
  ...fibLabelPlacementStyles(FIB_LABEL_DEFAULTS),
];

/**
 * The painter's view of the stored style values: the trend line and the shown levels in one colour while
 * one-colour mode is on, the stroke those levels share, the band's opacity and the label settings. The
 * levels are read from the rows the tool declares, defaulting to the rows every level tool offers. A row
 * or choice the values do not name reads as its declared default; a level reads only when it is shown
 * and holds a number its line can be drawn at.
 */
export function readFibLevelSettings(
  settings: SettingValues,
  levelStyles: readonly SettingStyleLevel[] = FIB_LEVEL_STYLES,
): FibLevelSettings {
  const oneColor = readUseOneColor(settings);
  return {
    trendLine: withOneColor(readLineStyle(settings, FIB_TREND_LINE_ID), oneColor),
    levels: readLevels(settings, levelStyles, oneColor),
    stroke: readLevelStroke(settings),
    bandOpacityPercent: readFibBackgroundOpacityPercent(settings, BACKGROUND_ID),
    labels: readLabels(settings),
    levelText: readLevelText(settings),
  };
}

/**
 * The text of one level's label: the ratio and the price the level sits at, each only when the labels
 * show it. A hidden part leaves no gap behind, so prices alone read `(1234.50)` and levels alone `0.618`;
 * while the tool's Labels switch is off the label writes nothing at all.
 */
export function fibLevelLabel(level: number, priceText: string, labels: FibLabelSettings): string {
  if (!labels.showLabels) {
    return '';
  }
  const levelText = labels.showLevels ? formatLevel(level, labels.format) : '';
  const priceLabel = labels.showPrices ? `(${priceText})` : '';
  return [levelText, priceLabel].filter((part) => part !== '').join(' ');
}

/** The one colour every level and the trend line take, or `undefined` while the switch is off. */
function readUseOneColor(settings: SettingValues): string | undefined {
  if (settings[settingStyleKey(USE_ONE_COLOR_ID, 'visible')] !== true) {
    return undefined;
  }
  const color = settings[settingStyleKey(USE_ONE_COLOR_ID, 'color')];
  return isColorText(color) ? color : undefined;
}

/** A painted thing in the one colour, when one-colour mode is on. */
function withOneColor<T extends { color: string }>(style: T, oneColor: string | undefined): T {
  return oneColor === undefined ? style : { ...style, color: oneColor };
}

/** The settings key one level's own text is stored under. */
export function fibLevelTextKey(levelId: string): string {
  return settingStyleKey(levelId, LEVEL_TEXT_SETTING_ID);
}

/** The shown levels of one tool, in the one colour while that mode is on, ascending by the ratio they sit at. */
function readLevels(
  settings: SettingValues,
  levelStyles: readonly SettingStyleLevel[],
  oneColor: string | undefined,
): FibLevel[] {
  return sortedLevelsOf(levelStyles, (definition) => readLevel(settings, definition, oneColor));
}

/** Every level row a tool declares, shown or hidden, ascending by the ratio it sits at. */
export function fibAllLevelsOf(settings: SettingValues, levelStyles: readonly SettingStyleLevel[]): FibLevel[] {
  return sortedLevelsOf(levelStyles, (definition) => readLevelRow(settings, definition));
}

/** The levels a reader accepts, ascending by the ratio they sit at. */
function sortedLevelsOf(
  levelStyles: readonly SettingStyleLevel[],
  readRow: (definition: SettingStyleLevel) => FibLevel | undefined,
): FibLevel[] {
  const levels: FibLevel[] = [];
  for (const definition of levelStyles) {
    const level = readRow(definition);
    if (level !== undefined) {
      levels.push(level);
    }
  }
  return levels.sort((left, right) => left.value - right.value);
}

/** One level row as the painter reads it, or `undefined` while the row is hidden or holds no ratio. */
function readLevel(
  settings: SettingValues,
  definition: SettingStyleLevel,
  oneColor: string | undefined,
): FibLevel | undefined {
  if (settings[settingStyleKey(definition.id, 'visible')] !== true) {
    return undefined;
  }
  const level = readLevelRow(settings, definition);
  return level === undefined ? undefined : withOneColor(level, oneColor);
}

/** One level row's ratio, colour and own text, or `undefined` while the row holds no ratio. */
function readLevelRow(settings: SettingValues, definition: SettingStyleLevel): FibLevel | undefined {
  const value = settings[settingStyleKey(definition.id, 'value')];
  if (!isFiniteNumber(value)) {
    return undefined;
  }
  const color = settings[settingStyleKey(definition.id, 'color')];
  const text = settings[fibLevelTextKey(definition.id)];
  return {
    id: definition.id,
    value,
    color: isColorText(color) ? color : definition.defaults.color,
    text: typeof text === 'string' ? text : (definition.defaults.text ?? EMPTY_LEVEL_TEXT),
  };
}

/** The stroke the levels share, from the two choices that pick its thickness and its dash pattern. */
function readLevelStroke(settings: SettingValues): FibLevelSettings['stroke'] {
  const widthChoice = readChoice(settings, LEVELS_WIDTH_ID, LEVEL_WIDTH_CHOICES, DEFAULT_LEVEL_WIDTH_CHOICE);
  return {
    width: Number(widthChoice),
    style: readChoice(settings, LEVELS_LINE_STYLE_ID, LEVEL_LINE_STYLES, DEFAULT_LEVEL_LINE_STYLE),
  };
}

/** How solid one background row shades the stretch between its levels; a hidden background paints nothing. */
export function readFibBackgroundOpacityPercent(settings: SettingValues, id: string): number {
  if (settings[settingStyleKey(id, 'visible')] !== true) {
    return BAND_OPACITY_MIN_PERCENT;
  }
  const opacity = settings[settingStyleKey(id, 'opacity')];
  return isOpacityPercent(opacity) ? opacity : DEFAULT_BAND_OPACITY_PERCENT;
}

/** What the level labels print, how they are aligned and how large they are drawn. */
function readLabels(settings: SettingValues): FibLabelSettings {
  const fontSizeChoice = readChoice(
    settings,
    LABELS_FONT_SIZE_ID,
    FONT_SIZE_CHOICES,
    String(FIB_LABEL_DEFAULTS.fontSize),
  );
  return {
    showLabels: readToggle(settings, LABELS_ID, FIB_LABEL_DEFAULTS.showLabels),
    showPrices: readToggle(settings, SHOW_PRICES_ID, FIB_LABEL_DEFAULTS.showPrices),
    showLevels: readToggle(settings, SHOW_LEVELS_ID, FIB_LABEL_DEFAULTS.showLevels),
    format: readChoice(settings, LEVELS_FORMAT_ID, LEVELS_FORMATS, FIB_LABEL_DEFAULTS.format),
    hAlign: readChoice(settings, LABELS_H_ALIGN_ID, TEXT_HORIZONTAL_ALIGNMENTS, FIB_LABEL_DEFAULTS.hAlign),
    vAlign: readChoice(settings, LABELS_V_ALIGN_ID, TEXT_VERTICAL_ALIGNMENTS, FIB_LABEL_DEFAULTS.vAlign),
    fontSize: Number(fontSizeChoice),
  };
}

/** What a level's own text is, where along the line it sits and how it aligns vertically. */
function readLevelText(settings: SettingValues): FibLevelTextSettings {
  return {
    showText: readToggle(settings, SHOW_TEXT_ID, FIB_LEVEL_TEXT_DEFAULTS.showText),
    hAlign: readChoice(settings, TEXT_H_ALIGN_ID, TEXT_HORIZONTAL_ALIGNMENTS, FIB_LEVEL_TEXT_DEFAULTS.hAlign),
    vAlign: readChoice(settings, TEXT_V_ALIGN_ID, TEXT_VERTICAL_ALIGNMENTS, FIB_LEVEL_TEXT_DEFAULTS.vAlign),
  };
}

/** A toggle row's checkbox, or the state its row starts in while nothing readable is stored. */
function readToggle(settings: SettingValues, id: string, fallback: boolean): boolean {
  const stored = settings[settingStyleKey(id, 'visible')];
  return typeof stored === 'boolean' ? stored : fallback;
}

/** One of the choices a row offers, or the choice the row starts at while the stored one is unreadable. */
function readChoice<T extends string>(settings: SettingValues, id: string, choices: readonly T[], defaultChoice: T): T {
  const stored = settings[id];
  return choices.some((choice) => choice === stored) ? (stored as T) : defaultChoice;
}

/** Whether the stored value is a number a level or an opacity can be read from. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Whether the stored value is a whole percent an opacity row accepts. */
function isOpacityPercent(value: unknown): value is number {
  return isFiniteNumber(value) && value >= BAND_OPACITY_MIN_PERCENT && value <= BAND_OPACITY_MAX_PERCENT;
}

/** The drop-down title of one choice: the choice's own word, capitalised. */
function choiceTitle(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

/** A level's ratio as its label prints it: a plain fraction, or that fraction in percent. */
function formatLevel(level: number, format: FibLevelsFormat): string {
  if (format === 'percents') {
    return `${(level * PERCENT_SCALE).toFixed(PERCENT_DECIMALS)}%`;
  }
  return formatLevelValue(level);
}

/** A ratio as plain decimal text: at most three decimals, with no trailing zeros. */
function formatLevelValue(level: number): string {
  return level.toFixed(LEVEL_VALUE_DECIMALS).replace(/\.?0+$/, '');
}
