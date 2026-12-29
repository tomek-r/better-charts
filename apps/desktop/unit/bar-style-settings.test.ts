import { afterEach, expect, test } from 'vitest';
import { barStyleSettingSections, barStyleSettingsByStyle } from '../src/features/chart/chartSettings/barStyleSettings';
import type { ChartSettingField } from '../src/features/chart/chartSettings/settingFields';
import {
  FOOTPRINT_IMBALANCE_FIELDS,
  FOOTPRINT_LABELS_FIELDS,
  FOOTPRINT_SECTION_TITLES,
  FOOTPRINT_VOLUME_FIELDS,
} from '../src/features/chart/chartSettings/volumeFootprintSettings';
import { BAR_STYLES, barStyleLabel, type BarStyle } from '../src/features/chart/engine/barStyle/barStyles';
import {
  darkPalette,
  lightPalette,
  setActivePalette,
  type ThemeMode,
  type ThemePalette,
} from '../src/shared/theme/palette';

afterEach(() => {
  setActivePalette('dark');
});

/** The two themes every palette-resolved default is read against. */
const THEMES: readonly { readonly mode: ThemeMode; readonly palette: ThemePalette }[] = [
  { mode: 'dark', palette: darkPalette },
  { mode: 'light', palette: lightPalette },
];

/** One field a settings section is expected to hold: its stored key, its caption and its default value. */
interface ExpectedField {
  readonly key: string;
  readonly label: string;
  readonly defaultValue: unknown;
}

/** One bar style whose settings section is pinned down field by field against the active theme. */
interface StyleFieldsCase {
  readonly style: BarStyle;
  readonly expectedFields: (palette: ThemePalette) => readonly ExpectedField[];
}

/** A field's stored key and its caption, as the dialog labels the row. */
type FieldEntry = readonly [string, string];

function fieldEntries(fields: readonly ChartSettingField[]): readonly FieldEntry[] {
  return fields.map((field) => [field.key, field.label]);
}

function fieldByKey(fields: readonly ChartSettingField[], key: string): ChartSettingField {
  const field = fields.find((entry) => entry.key === key);
  if (field === undefined) {
    throw new Error(`Unknown setting field: ${key}`);
  }
  return field;
}

/** Asserts a section holds exactly `expected`, in order, each field defaulted as the theme resolves it. */
function expectFields(fields: readonly ChartSettingField[], expected: readonly ExpectedField[]): void {
  expect(fieldEntries(fields)).toEqual(expected.map((field) => [field.key, field.label]));
  for (const field of expected) {
    expect(fieldByKey(fields, field.key).defaultValue).toEqual(field.defaultValue);
  }
}

function expectedBarsFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'colorByPreviousClose', label: 'Color bars based on previous close', defaultValue: false },
    { key: 'colors', label: 'Colors', defaultValue: { up: palette.up, down: palette.down } },
    { key: 'thinBars', label: 'Thin bars', defaultValue: true },
    { key: 'hlcBars', label: 'HLC bars', defaultValue: false },
  ];
}

function expectedCandleFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'colorByPreviousClose', label: 'Color bars based on previous close', defaultValue: false },
    { key: 'body', label: 'Body', defaultValue: { visible: true, up: palette.up, down: palette.down } },
    { key: 'borders', label: 'Borders', defaultValue: { visible: false, up: palette.up, down: palette.down } },
    { key: 'wick', label: 'Wick', defaultValue: { visible: true, up: palette.up, down: palette.down } },
  ];
}

function expectedHighLowFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'body', label: 'Body', defaultValue: { visible: true, color: palette.info } },
    { key: 'borders', label: 'Borders', defaultValue: { visible: true, color: palette.info } },
    { key: 'labels', label: 'Labels', defaultValue: { visible: true, color: palette.info } },
  ];
}

function expectedLineFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'priceSource', label: 'Price source', defaultValue: 'close' },
    { key: 'lineColor', label: 'Line', defaultValue: palette.info },
    { key: 'lineWidth', label: 'Line width', defaultValue: 2 },
  ];
}

function expectedAreaFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    ...expectedLineFields(palette),
    { key: 'fillTop', label: 'Fill top', defaultValue: palette.infoWash },
    { key: 'fillBottom', label: 'Fill bottom', defaultValue: palette.infoClear },
  ];
}

function expectedBaselineFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'priceSource', label: 'Price source', defaultValue: 'close' },
    { key: 'baseLevel', label: 'Base level', defaultValue: 50 },
    { key: 'topLine', label: 'Top line', defaultValue: palette.up },
    { key: 'topFill', label: 'Top fill', defaultValue: palette.upWash },
    { key: 'bottomLine', label: 'Bottom line', defaultValue: palette.down },
    { key: 'bottomFill', label: 'Bottom fill', defaultValue: palette.sellWashStrong },
    { key: 'lineWidth', label: 'Line width', defaultValue: 2 },
  ];
}

function expectedKagiFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'reversalMethod', label: 'Reversal amount assignment method', defaultValue: 'atr' },
    { key: 'atrLength', label: 'ATR length', defaultValue: 14 },
    { key: 'reversal', label: 'Reversal amount', defaultValue: 1 },
    { key: 'percentage', label: 'Percentage', defaultValue: 1 },
    { key: 'yangColor', label: 'Yang', defaultValue: palette.up },
    { key: 'yangLineWidth', label: 'Yang line width', defaultValue: 3 },
    { key: 'yinColor', label: 'Yin', defaultValue: '#ef5350' },
    { key: 'yinLineWidth', label: 'Yin line width', defaultValue: 1 },
  ];
}

function expectedPointFigureFields(palette: ThemePalette): readonly ExpectedField[] {
  return [
    { key: 'source', label: 'Source', defaultValue: 'highLow' },
    { key: 'boxMethod', label: 'Box size assignment method', defaultValue: 'atr' },
    { key: 'atrLength', label: 'ATR length', defaultValue: 14 },
    { key: 'boxSize', label: 'Box size', defaultValue: 1 },
    { key: 'percentage', label: 'Percentage', defaultValue: 1 },
    { key: 'reversal', label: 'Reversal amount', defaultValue: 3 },
    { key: 'upColor', label: 'Up color', defaultValue: palette.up },
    { key: 'downColor', label: 'Down color', defaultValue: '#ef5350' },
  ];
}

const STYLE_FIELDS_CASES: readonly StyleFieldsCase[] = [
  { style: 'bars', expectedFields: expectedBarsFields },
  { style: 'candles', expectedFields: expectedCandleFields },
  { style: 'highLow', expectedFields: expectedHighLowFields },
  { style: 'line', expectedFields: expectedLineFields },
  { style: 'area', expectedFields: expectedAreaFields },
  { style: 'baseline', expectedFields: expectedBaselineFields },
  { style: 'kagi', expectedFields: expectedKagiFields },
  { style: 'pointFigure', expectedFields: expectedPointFigureFields },
];

test('every bar style has a settings section captioned with its menu label', () => {
  const byStyle = barStyleSettingsByStyle();

  for (const style of BAR_STYLES) {
    expect(byStyle[style].title).toBe(barStyleLabel(style));
  }
});

for (const { style, expectedFields } of STYLE_FIELDS_CASES) {
  test(`${style} settings caption every field and resolve its default against each theme`, () => {
    for (const { mode, palette: theme } of THEMES) {
      setActivePalette(mode);

      expectFields(barStyleSettingsByStyle()[style].fields, expectedFields(theme));
    }
  });
}

test('volume footprint sections caption the candle rows and the footprint groups they split', () => {
  for (const { mode } of THEMES) {
    setActivePalette(mode);
    const sections = barStyleSettingSections('volumeFootprint');

    expect(sections.map((section) => section.title)).toEqual([
      FOOTPRINT_SECTION_TITLES[0],
      FOOTPRINT_SECTION_TITLES[1],
      FOOTPRINT_SECTION_TITLES[2],
    ]);
    expect(sections[0].fields).toEqual([...barStyleSettingsByStyle().candles.fields, ...FOOTPRINT_VOLUME_FIELDS]);
    expect(sections[1].fields).toEqual(FOOTPRINT_IMBALANCE_FIELDS);
    expect(sections[2].fields).toEqual(FOOTPRINT_LABELS_FIELDS);
  }
});

test('other bar styles draw the one section the style table holds for them', () => {
  for (const style of ['candles', 'area'] as const) {
    expect(barStyleSettingSections(style)).toEqual([barStyleSettingsByStyle()[style]]);
  }
});
