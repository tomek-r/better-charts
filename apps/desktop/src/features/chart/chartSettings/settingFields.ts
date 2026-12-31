import { BID_ASK_DRAWING_MODES, type BidAskDrawingMode } from '../engine/surface/chartScalesAppearance';
import { parseHexColor } from '../../../shared/theme/hexColor';
import { samePlainValue } from '../../../shared/samePlainValue';
import type { LineDashStyle } from '../../../shared/ui/colorPicker/LinePreview';

/** The body and border colours of rising and falling price. */
export type ColorPairValue = {
  readonly up: string;
  readonly down: string;
};

/** A colour pair a checkbox turns on and off, such as a candle's body. */
type ToggledColorPairValue = {
  readonly visible: boolean;
  readonly up: string;
  readonly down: string;
};

/** A colour a checkbox turns on and off, such as the labels of a high-low bar. */
export type ToggledColorValue = {
  readonly visible: boolean;
  readonly color: string;
};

/** One of a field's options that a checkbox turns on and off, such as a P&L shown in money or in points. */
export type ToggledChoiceValue = {
  readonly visible: boolean;
  readonly value: string;
};

/** A line a setting draws: its colour and the pattern it is dashed in. */
export type LineValue = {
  readonly color: string;
  readonly style: LineDashStyle;
};

/** A line a setting draws at a thickness it sets too, such as the pointer's crosshair. */
export type SizedLineValue = LineValue & {
  /** The line's thickness in whole CSS pixels. */
  readonly width: number;
};

/** A line a checkbox draws and hides, such as a grid line. */
type ToggledLineValue = {
  readonly visible: boolean;
  readonly color: string;
  readonly style: LineDashStyle;
};

/** The ways a background fill is painted: in one colour, or in two blended from the top down. */
export const BACKGROUND_FILL_MODES = ['solid', 'gradient'] as const;

export type BackgroundFillMode = (typeof BACKGROUND_FILL_MODES)[number];

/** A fill drawn in one colour, or as a gradient from its top colour to its bottom one. */
export type BackgroundFillValue = {
  readonly mode: BackgroundFillMode;
  readonly color: string;
  readonly bottomColor: string;
};

/** What a quote scale draws of its bid and ask: line and label, line, label, or nothing. */
export const QUOTE_LINE_MODES = BID_ASK_DRAWING_MODES;

export type QuoteLineMode = BidAskDrawingMode;

/** The bid and ask lines of the price scale: what is drawn of them, and each one's colour. */
export type QuoteLinesValue = {
  readonly mode: QuoteLineMode;
  readonly bid: string;
  readonly ask: string;
};

/** Text drawn in a colour at a size in pixels, such as the numbers of a scale. */
type TextStyleValue = {
  readonly color: string;
  readonly fontSize: number;
};

/** The dash patterns a line can be drawn with. */
export const LINE_DASH_STYLES: readonly LineDashStyle[] = ['solid', 'dashed', 'dotted'];

/** The thicknesses a line can be drawn at, in whole CSS pixels, which a thickness picker offers. */
export const LINE_WIDTHS: readonly number[] = [1, 2, 3, 4];

/** The sizes text can be drawn at, in pixels. */
export const TEXT_FONT_SIZES: readonly number[] = [10, 11, 12, 13, 14, 16, 18, 20];

/** The whole numbers a field holds, bounds included. */
export type NumberRange = {
  readonly min: number;
  readonly max: number;
};

/** The numbers a decimal field holds, bounds included, and the step each edit moves by. */
export type DecimalRange = NumberRange & {
  readonly step: number;
};

/** The whole percents a percent field holds. */
export const PERCENT_RANGE: NumberRange = { min: 0, max: 100 };

/** The whole counts a bar count field holds, such as the bars kept to the right of the last bar. */
export const BAR_COUNT_RANGE: NumberRange = { min: 0, max: 50 };

/** Any value a declared field can hold. */
export type ChartSettingValue =
  | boolean
  | number
  | string
  | readonly string[]
  | ColorPairValue
  | ToggledColorPairValue
  | ToggledColorValue
  | ToggledChoiceValue
  | LineValue
  | SizedLineValue
  | ToggledLineValue
  | BackgroundFillValue
  | QuoteLinesValue
  | TextStyleValue;

interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

/** The switch another field is drawn by: a row is shown only while that field holds one of the values named. */
interface SettingFieldVisibility {
  readonly key: string;
  readonly values: readonly ChartSettingValue[];
}

/** The names a colour pair's two pickers take, where "up" and "down" would not say which side is which. */
export interface ColorPairNames {
  readonly up: string;
  readonly down: string;
}

interface SettingFieldIdentity {
  readonly key: string;
  readonly label: string;
  readonly visibleWhen?: SettingFieldVisibility;
}

/** What a row that holds a whole number shows after it, e.g. "%" or "bars". */
interface NumberFieldUnit {
  readonly unit?: string;
}

export interface CheckboxSettingField extends SettingFieldIdentity {
  readonly kind: 'checkbox';
  readonly defaultValue: boolean;
}

export interface ToggledColorPairSettingField extends SettingFieldIdentity {
  readonly kind: 'toggledColorPair';
  readonly defaultValue: ToggledColorPairValue;
  /** The two pickers' names, for a pair whose sides are not "up" and "down", such as a buy and a sell colour. */
  readonly colorNames?: ColorPairNames;
}

export interface ToggledColorSettingField extends SettingFieldIdentity {
  readonly kind: 'toggledColor';
  readonly defaultValue: ToggledColorValue;
}

export interface ColorPairSettingField extends SettingFieldIdentity {
  readonly kind: 'colorPair';
  readonly defaultValue: ColorPairValue;
}

/** A checkbox and a drop-down in one row, such as the P&L a checkbox shows in the unit the drop-down names. */
export interface ToggledChoiceSettingField extends SettingFieldIdentity {
  readonly kind: 'toggledChoice';
  readonly defaultValue: ToggledChoiceValue;
  readonly options: readonly ChoiceOption[];
}

export interface ColorSettingField extends SettingFieldIdentity {
  readonly kind: 'color';
  readonly defaultValue: string;
}

export interface LineWidthSettingField extends SettingFieldIdentity {
  readonly kind: 'lineWidth';
  readonly defaultValue: number;
}

export interface ToggledLineSettingField extends SettingFieldIdentity {
  readonly kind: 'toggledLine';
  readonly defaultValue: ToggledLineValue;
}

export interface SizedLineSettingField extends SettingFieldIdentity {
  readonly kind: 'sizedLine';
  readonly defaultValue: SizedLineValue;
}

export interface BackgroundFillSettingField extends SettingFieldIdentity {
  readonly kind: 'backgroundFill';
  readonly defaultValue: BackgroundFillValue;
}

export interface QuoteLinesSettingField extends SettingFieldIdentity {
  readonly kind: 'quoteLines';
  readonly defaultValue: QuoteLinesValue;
}

export interface TextStyleSettingField extends SettingFieldIdentity {
  readonly kind: 'textStyle';
  readonly defaultValue: TextStyleValue;
}

export interface ChoiceSettingField extends SettingFieldIdentity {
  readonly kind: 'choice';
  readonly defaultValue: string;
  readonly options: readonly ChoiceOption[];
  /** Values older versions stored, each mapped to the option this build offers instead. */
  readonly renamedValues?: ReadonlyMap<string, string>;
}

export interface PercentSettingField extends SettingFieldIdentity, NumberFieldUnit {
  readonly kind: 'percent';
  readonly defaultValue: number;
}

export interface BarCountSettingField extends SettingFieldIdentity, NumberFieldUnit {
  readonly kind: 'barCount';
  readonly defaultValue: number;
}

/** A number a chart type's own rule reads, such as a brick's box size: any value its range allows. */
export interface DecimalSettingField extends SettingFieldIdentity, NumberFieldUnit {
  readonly kind: 'decimal';
  readonly defaultValue: number;
  readonly range: DecimalRange;
}

/** A whole number a field counts, such as the bars an average spans: a fraction is refused. */
export interface WholeNumberSettingField extends SettingFieldIdentity, NumberFieldUnit {
  readonly kind: 'wholeNumber';
  readonly defaultValue: number;
  readonly range: NumberRange;
}

/** A short list of colours one row edits, such as the four shades a footprint side's cells are graded through. */
export interface ColorListSettingField extends SettingFieldIdentity {
  readonly kind: 'colorList';
  readonly defaultValue: readonly string[];
  /** How many colours the row holds, which a stored list must name exactly. */
  readonly length: number;
}

/** One row of a settings dialog, declaring the value it holds. */
export type ChartSettingField =
  | CheckboxSettingField
  | ToggledColorPairSettingField
  | ToggledColorSettingField
  | ColorPairSettingField
  | ToggledChoiceSettingField
  | ColorSettingField
  | LineWidthSettingField
  | ToggledLineSettingField
  | SizedLineSettingField
  | BackgroundFillSettingField
  | QuoteLinesSettingField
  | TextStyleSettingField
  | ChoiceSettingField
  | PercentSettingField
  | BarCountSettingField
  | DecimalSettingField
  | WholeNumberSettingField
  | ColorListSettingField;

/**
 * A field declared by its kind, key, label and default value, plus its kind's own extras (options, range or
 * unit) where it has any. The declaration sites read the same as the field they build.
 */
export function settingField<K extends ChartSettingField['kind']>(
  kind: K,
  key: string,
  label: string,
  defaultValue: Extract<ChartSettingField, { kind: K }>['defaultValue'],
  extras?: Omit<Extract<ChartSettingField, { kind: K }>, 'kind' | 'key' | 'label' | 'defaultValue'>,
): Extract<ChartSettingField, { kind: K }> {
  return { kind, key, label, defaultValue, ...extras } as Extract<ChartSettingField, { kind: K }>;
}

/** A titled group of fields, which a settings panel draws as one caption above their rows. */
export interface SettingsSectionFields {
  readonly title: string;
  readonly fields: readonly ChartSettingField[];
}

type SettingKind = ChartSettingField['kind'];

const COLOR_PAIR_KEYS = ['up', 'down'];
const TOGGLED_COLOR_PAIR_KEYS = ['visible', 'up', 'down'];
const TOGGLED_COLOR_KEYS = ['visible', 'color'];
const TOGGLED_CHOICE_KEYS = ['visible', 'value'];
const LINE_KEYS = ['color', 'style'];
const SIZED_LINE_KEYS = ['color', 'style', 'width'];
const TOGGLED_LINE_KEYS = ['visible', 'color', 'style'];
const BACKGROUND_FILL_KEYS = ['mode', 'color', 'bottomColor'];
const QUOTE_LINES_KEYS = ['mode', 'bid', 'ask'];
const TEXT_STYLE_KEYS = ['color', 'fontSize'];

/** The thickness a value stored before a line had a width reads as. */
const DEFAULT_LINE_WIDTH = 1;

function readBoolean(raw: unknown): boolean | undefined {
  return typeof raw === 'boolean' ? raw : undefined;
}

function readColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  return parseHexColor(raw) === undefined ? undefined : raw;
}

function readIntegerInRange(raw: unknown, range: NumberRange): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < range.min || raw > range.max) {
    return undefined;
  }
  return raw;
}

/** The option a stored value names, undefined when it names none of them. */
function findOption<Option>(raw: unknown, options: readonly Option[]): Option | undefined {
  return options.find((option) => option === raw);
}

function readDecimal(raw: unknown, range: DecimalRange): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < range.min || raw > range.max) {
    return undefined;
  }
  return raw;
}

/** A stored list of colours, kept only when it holds exactly `length` readable ones. */
function readColorList(raw: unknown, length: number): readonly string[] | undefined {
  if (!Array.isArray(raw) || raw.length !== length) {
    return undefined;
  }
  const colors: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || parseHexColor(entry) === undefined) {
      return undefined;
    }
    colors.push(entry);
  }
  return colors;
}

/** The option a stored choice names: a value older versions stored reads as the option it now names. */
function readChoice(
  raw: unknown,
  options: readonly ChoiceOption[],
  renamedValues?: ReadonlyMap<string, string>,
): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const value = renamedValues?.get(raw) ?? raw;
  return options.some((option) => option.value === value) ? value : undefined;
}

function hasExactKeys(raw: unknown, expectedKeys: readonly string[]): raw is Readonly<Record<string, unknown>> {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const actualKeys = Object.keys(raw);
  if (actualKeys.length !== expectedKeys.length) {
    return false;
  }
  return expectedKeys.every((key) => actualKeys.includes(key));
}

/**
 * The fields of a record read through their readers, built in the readers' order; undefined when any field
 * does not read. Callers that know the stored shape check its keys themselves (readSizedLine does).
 */
function readFields<T>(
  record: Readonly<Record<string, unknown>>,
  readers: Readonly<Record<string, (value: unknown) => unknown>>,
): T | undefined {
  const value: Record<string, unknown> = {};
  for (const [field, read] of Object.entries(readers)) {
    const entry = read(record[field]);
    if (entry === undefined) {
      return undefined;
    }
    value[field] = entry;
  }
  return value as T;
}

/** A stored object read field by field, kept only when it holds exactly the keys its readers name. */
function readObject<T>(
  raw: unknown,
  keys: readonly string[],
  readers: Readonly<Record<string, (value: unknown) => unknown>>,
): T | undefined {
  return hasExactKeys(raw, keys) ? readFields(raw, readers) : undefined;
}

function readColorPair(raw: unknown): ColorPairValue | undefined {
  return readObject<ColorPairValue>(raw, COLOR_PAIR_KEYS, { up: readColor, down: readColor });
}

function readToggledColorPair(raw: unknown): ToggledColorPairValue | undefined {
  return readObject<ToggledColorPairValue>(raw, TOGGLED_COLOR_PAIR_KEYS, {
    visible: readBoolean,
    up: readColor,
    down: readColor,
  });
}

function readToggledColor(raw: unknown): ToggledColorValue | undefined {
  return readObject<ToggledColorValue>(raw, TOGGLED_COLOR_KEYS, { visible: readBoolean, color: readColor });
}

function readToggledChoice(raw: unknown, options: readonly ChoiceOption[]): ToggledChoiceValue | undefined {
  return readObject<ToggledChoiceValue>(raw, TOGGLED_CHOICE_KEYS, {
    visible: readBoolean,
    value: (entry) => readChoice(entry, options),
  });
}

function readLineParts(record: Readonly<Record<string, unknown>>): LineValue | undefined {
  return readFields<LineValue>(record, { color: readColor, style: (value) => findOption(value, LINE_DASH_STYLES) });
}

/** The colour and dash a record holds at `width`, undefined when any of the three does not read. */
function sizedLineOf(record: Readonly<Record<string, unknown>>, width: number | undefined): SizedLineValue | undefined {
  const line = readLineParts(record);
  if (line === undefined || width === undefined) {
    return undefined;
  }
  return { ...line, width };
}

/**
 * A line with the thickness it is drawn at. A value stored before the width existed keeps its
 * colour and dash, and reads one pixel wide.
 */
function readSizedLine(raw: unknown): SizedLineValue | undefined {
  if (hasExactKeys(raw, LINE_KEYS)) {
    return sizedLineOf(raw, DEFAULT_LINE_WIDTH);
  }
  return hasExactKeys(raw, SIZED_LINE_KEYS) ? sizedLineOf(raw, findOption(raw.width, LINE_WIDTHS)) : undefined;
}

function readToggledLine(raw: unknown): ToggledLineValue | undefined {
  return readObject<ToggledLineValue>(raw, TOGGLED_LINE_KEYS, {
    visible: readBoolean,
    color: readColor,
    style: (value) => findOption(value, LINE_DASH_STYLES),
  });
}

function readBackgroundFill(raw: unknown): BackgroundFillValue | undefined {
  return readObject<BackgroundFillValue>(raw, BACKGROUND_FILL_KEYS, {
    mode: (value) => findOption(value, BACKGROUND_FILL_MODES),
    color: readColor,
    bottomColor: readColor,
  });
}

function readQuoteLines(raw: unknown): QuoteLinesValue | undefined {
  return readObject<QuoteLinesValue>(raw, QUOTE_LINES_KEYS, {
    mode: (value) => findOption(value, QUOTE_LINE_MODES),
    bid: readColor,
    ask: readColor,
  });
}

function readTextStyle(raw: unknown): TextStyleValue | undefined {
  return readObject<TextStyleValue>(raw, TEXT_STYLE_KEYS, {
    color: readColor,
    fontSize: (value) => findOption(value, TEXT_FONT_SIZES),
  });
}

type SettingValueReader = (raw: unknown) => ChartSettingValue | undefined;

/** Whether a value is the fill a background row edits: the mode it names and the two colours it paints between. */
export function isBackgroundFillValue(value: unknown): value is BackgroundFillValue {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('mode' in value) || !('color' in value) || !('bottomColor' in value)) {
    return false;
  }
  return findOption(value.mode, BACKGROUND_FILL_MODES) !== undefined;
}

/** One reader per kind; the kinds whose bounds live in the field's own declaration read it there. */
const SETTING_VALUE_READERS: Readonly<
  Record<Exclude<SettingKind, 'choice' | 'toggledChoice' | 'decimal' | 'wholeNumber' | 'colorList'>, SettingValueReader>
> = {
  checkbox: readBoolean,
  toggledColorPair: readToggledColorPair,
  toggledColor: readToggledColor,
  colorPair: readColorPair,
  color: readColor,
  lineWidth: (raw) => findOption(raw, LINE_WIDTHS),
  toggledLine: readToggledLine,
  sizedLine: readSizedLine,
  backgroundFill: readBackgroundFill,
  quoteLines: readQuoteLines,
  textStyle: readTextStyle,
  percent: (raw) => readIntegerInRange(raw, PERCENT_RANGE),
  barCount: (raw) => readIntegerInRange(raw, BAR_COUNT_RANGE),
};

/** The value `raw` holds if it fits the field's kind, undefined when it does not. */
export function readSettingValue(field: ChartSettingField, raw: unknown): ChartSettingValue | undefined {
  if (field.kind === 'choice') {
    return readChoice(raw, field.options, field.renamedValues);
  }
  if (field.kind === 'toggledChoice') {
    return readToggledChoice(raw, field.options);
  }
  if (field.kind === 'decimal') {
    return readDecimal(raw, field.range);
  }
  if (field.kind === 'wholeNumber') {
    return readIntegerInRange(raw, field.range);
  }
  if (field.kind === 'colorList') {
    return readColorList(raw, field.length);
  }
  return SETTING_VALUE_READERS[field.kind](raw);
}

/** Whether a stored value is a colour list, which no object comparison reaches. */
export function isColorList(value: ChartSettingValue): value is readonly string[] {
  if (!Array.isArray(value)) {
    return false;
  }
  const entries: readonly unknown[] = value;
  return entries.every((entry) => typeof entry === 'string');
}

/** Equality that looks inside the object kinds, so a reloaded copy matches the value it came from. */
export function sameSettingValue(first: ChartSettingValue, second: ChartSettingValue): boolean {
  return samePlainValue(first, second);
}
