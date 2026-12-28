import { BAR_STYLES, DEFAULT_BAR_STYLE, isBarStyle, type BarStyle } from '../engine/barStyle/barStyles';
import { resolveStatusLineBackgroundColor } from '../engine/legend/statusLineAppearance';
import { EXCHANGE_TIME_ZONE, isKnownChartTimeZone } from '../timeZone/chartTimeZones';
import { barStyleSettingsByStyle } from './barStyleSettings';
import { canvasFields } from './canvasSettings';
import { DEFAULT_CHART_PRICE, isChartPrice, type ChartPrice } from './chartPrice';
import { readSavedIndicators, sameSavedIndicators, type SavedIndicator } from './savedIndicators';
import { scalesFields } from './scalesSettings';
import { statusLineFields } from './statusLineSettings';
import { readSettingValue, sameSettingValue, type ChartSettingField, type ChartSettingValue } from './settingFields';
import { tradingFields } from './tradingSettings';
import { isBooleanValue } from './valueTypeCheckers';

/** The values one group of fields holds, keyed by field key. */
type SettingValues = Readonly<Record<string, ChartSettingValue>>;

/** The fields a bar type actually sets, keyed by field key. */
export type BarStyleSettingValues = SettingValues;

/** The canvas fields a chart sets, keyed by field key. */
export type CanvasSettingValues = SettingValues;

/** The scales and lines fields a chart sets, keyed by field key. */
export type ScalesSettingValues = SettingValues;

/** The status line fields a chart sets, keyed by field key. */
export type StatusLineSettingValues = SettingValues;

/** The trading fields a chart sets, keyed by field key. */
export type TradingSettingValues = SettingValues;

/** The groups of settings a chart keeps as layers of its own, beside its bar style and time zone. */
export type SettingsGroupKey = 'canvas' | 'scales' | 'statusLine' | 'trading';

/** A chart's settings with every bar type's fields, the canvas's, the scales' and the trading's filled in. */
export interface ChartSettings {
  readonly barStyle: BarStyle;
  readonly timeZone: string;
  /** Whether the object tree's bars row hides the price bars, which leaves the drawings and indicators drawn. */
  readonly priceBarsHidden: boolean;
  /** Which price this symbol's tick-built intervals are built from, one chart per symbol. */
  readonly chartPrice: ChartPrice;
  readonly barStyles: Readonly<Record<BarStyle, BarStyleSettingValues>>;
  readonly canvas: CanvasSettingValues;
  readonly scales: ScalesSettingValues;
  readonly statusLine: StatusLineSettingValues;
  readonly trading: TradingSettingValues;
  readonly indicators: readonly SavedIndicator[];
}

/** Sparse settings: only what a stored template or a chart's overrides set. */
export interface ChartSettingsLayer {
  readonly barStyle?: BarStyle;
  readonly timeZone?: string;
  readonly priceBarsHidden?: boolean;
  readonly chartPrice?: ChartPrice;
  readonly barStyles?: Readonly<Partial<Record<BarStyle, BarStyleSettingValues>>>;
  readonly canvas?: CanvasSettingValues;
  readonly scales?: ScalesSettingValues;
  readonly statusLine?: StatusLineSettingValues;
  readonly trading?: TradingSettingValues;
  readonly indicators?: readonly SavedIndicator[];
}

type BarStylesByStyle = Readonly<Record<BarStyle, BarStyleSettingValues>>;
type SparseBarStyles = Readonly<Partial<Record<BarStyle, BarStyleSettingValues>>>;
type GroupValues = Readonly<Record<SettingsGroupKey, SettingValues>>;
type SparseGroupValues = Readonly<Partial<Record<SettingsGroupKey, SettingValues>>>;
type MutableGroupValues = { -readonly [Key in SettingsGroupKey]?: SettingValues };
type MutableLayerFields = { -readonly [Key in keyof ChartSettingsLayer]: ChartSettingsLayer[Key] };

/** One group of fields the chart keeps as a layer of its own, such as the fields of its canvas. */
interface SettingsGroup {
  readonly key: SettingsGroupKey;
  readonly fields: readonly ChartSettingField[];
  /** Whether a stored layer may keep the values it read, the group's defaults merged in. */
  readonly keeps?: (values: SettingValues) => boolean;
  /** Adapts resolved group values for the active theme after layers are merged. */
  readonly normalize?: (values: SettingValues) => SettingValues;
}

/** The two margins that share the chart's height, and the most they may take of it together. */
const TOP_MARGIN_KEY = 'topMargin';
const BOTTOM_MARGIN_KEY = 'bottomMargin';
const MARGIN_PERCENT_LIMIT = 90;

/** One value per bar style, keyed by the style that names it; `BAR_STYLES` supplies the styles, so none is missed. */
function everyBarStyle(valuesFor: (style: BarStyle) => BarStyleSettingValues): BarStylesByStyle {
  const barStyles: Partial<Record<BarStyle, BarStyleSettingValues>> = {};
  for (const style of BAR_STYLES) {
    barStyles[style] = valuesFor(style);
  }
  // `BAR_STYLES` names every style, so the record now holds a value for each of them.
  return barStyles as BarStylesByStyle;
}

/** Every field's default, which is what a group of settings starts from. */
function defaultValues(fields: readonly ChartSettingField[]): SettingValues {
  const defaults: Record<string, ChartSettingValue> = {};
  for (const field of fields) {
    defaults[field.key] = field.defaultValue;
  }
  return defaults;
}

/** A group's settings with a layer's values over them; a later layer wins per field. */
function mergedValues(base: SettingValues, layer: SettingValues | undefined): SettingValues {
  return layer === undefined ? base : { ...base, ...layer };
}

function marginPercent(values: SettingValues, key: string): number {
  const value = values[key];
  return typeof value === 'number' ? value : 0;
}

/** Whether the margins take so much of the height that the chart's bars have no room left. */
function marginsLeaveNoHeight(canvas: SettingValues): boolean {
  const top = marginPercent(canvas, TOP_MARGIN_KEY);
  const bottom = marginPercent(canvas, BOTTOM_MARGIN_KEY);
  return top + bottom >= MARGIN_PERCENT_LIMIT;
}

/** Adapts a stored theme status-line background color to the active theme palette while keeping custom colors. */
function normalizeStatusLineValues(values: SettingValues): SettingValues {
  const background: unknown = values.background;
  if (
    !isSettingsRecord(background) ||
    typeof background.visible !== 'boolean' ||
    typeof background.color !== 'string'
  ) {
    return values;
  }
  const color = resolveStatusLineBackgroundColor(background.color);
  if (color === background.color) {
    return values;
  }
  return { ...values, background: { visible: background.visible, color } };
}

const TRADING_GROUP: SettingsGroup = { key: 'trading', fields: tradingFields() };

function settingsGroups(): readonly SettingsGroup[] {
  return [
    { key: 'canvas', fields: canvasFields(), keeps: (canvas) => !marginsLeaveNoHeight(canvas) },
    { key: 'scales', fields: scalesFields() },
    { key: 'statusLine', fields: statusLineFields(), normalize: normalizeStatusLineValues },
    TRADING_GROUP,
  ];
}

function groupDefaults(): GroupValues {
  return Object.fromEntries(settingsGroups().map((group) => [group.key, defaultValues(group.fields)])) as GroupValues;
}

function isSettingsRecord(raw: unknown): raw is Readonly<Record<string, unknown>> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

/** The stored value when it passes `guard`, undefined when it does not: a part that does not read says nothing. */
function readIf<T>(raw: unknown, guard: (value: unknown) => value is T): T | undefined {
  return guard(raw) ? raw : undefined;
}

/** Whether a stored value names a time zone the chart knows. */
function isKnownTimeZoneName(value: unknown): value is string {
  return typeof value === 'string' && isKnownChartTimeZone(value);
}

/** What read nothing is left out of its layer, so an empty entry never travels. */
function undefinedWhenEmpty<Fields extends object>(fields: Fields): Fields | undefined {
  return Object.keys(fields).length === 0 ? undefined : fields;
}

/** The values `raw` holds that fit their fields; a field that does not read is left out. */
function readSettingValues(fields: readonly ChartSettingField[], raw: unknown): SettingValues | undefined {
  if (!isSettingsRecord(raw)) {
    return undefined;
  }
  const values: Record<string, ChartSettingValue> = {};
  for (const field of fields) {
    const value = readSettingValue(field, raw[field.key]);
    if (value !== undefined) {
      values[field.key] = value;
    }
  }
  return undefinedWhenEmpty(values);
}

function readSparseBarStyles(raw: unknown): SparseBarStyles | undefined {
  if (!isSettingsRecord(raw)) {
    return undefined;
  }
  const sections = barStyleSettingsByStyle();
  const barStyles: Partial<Record<BarStyle, BarStyleSettingValues>> = {};
  for (const style of BAR_STYLES) {
    const values = readSettingValues(sections[style].fields, raw[style]);
    if (values !== undefined) {
      barStyles[style] = values;
    }
  }
  return undefinedWhenEmpty(barStyles);
}

/** A group's values when a stored layer may keep them; a group it cannot use drops them whole. */
function readGroupValues(group: SettingsGroup, raw: unknown): SettingValues | undefined {
  const values = readSettingValues(group.fields, raw);
  if (values === undefined) {
    return undefined;
  }
  const defaults = defaultValues(group.fields);
  const usable = group.keeps === undefined || group.keeps(mergedValues(defaults, values));
  return usable ? values : undefined;
}

/** One value per group that has one, keyed by the group that names it; a group without values is left out. */
function groupsOf(valuesFor: (group: SettingsGroup) => SettingValues | undefined): SparseGroupValues {
  const groups: MutableGroupValues = {};
  for (const group of settingsGroups()) {
    const values = valuesFor(group);
    if (values !== undefined) {
      groups[group.key] = values;
    }
  }
  return groups;
}

/** The groups a stored value fills: every group whose values read, the rest left out of the layer. */
function readGroups(raw: Readonly<Record<string, unknown>>): SparseGroupValues {
  return groupsOf((group) => readGroupValues(group, raw[group.key]));
}

/** A layer made of the parts that read; the parts that did not read stay out of it. */
function chartSettingsLayer(parts: ChartSettingsLayer, groups: SparseGroupValues): ChartSettingsLayer {
  const layer: MutableLayerFields = { ...groups };
  const fields: Record<string, unknown> = layer;
  for (const [key, value] of Object.entries(parts)) {
    if (value !== undefined) {
      fields[key] = value;
    }
  }
  return layer;
}

/** Each group's values with a layer's over them, every group merged by the same rule. */
function mergedGroups(settings: ChartSettings, layer: ChartSettingsLayer): GroupValues {
  return groupsOf((group) => {
    const merged = mergedValues(settings[group.key], layer[group.key]);
    return group.normalize === undefined ? merged : group.normalize(merged);
  }) as GroupValues;
}

function withLayer(settings: ChartSettings, layer: ChartSettingsLayer): ChartSettings {
  return {
    barStyle: layer.barStyle ?? settings.barStyle,
    timeZone: layer.timeZone ?? settings.timeZone,
    priceBarsHidden: layer.priceBarsHidden ?? settings.priceBarsHidden,
    chartPrice: layer.chartPrice ?? settings.chartPrice,
    barStyles: everyBarStyle((style) => mergedValues(settings.barStyles[style], layer.barStyles?.[style])),
    ...mergedGroups(settings, layer),
    indicators: layer.indicators ?? settings.indicators,
  };
}

/** Only the values `edited` changes of `base`, as the sparse layer of one group of settings. */
function changedValues(base: SettingValues, edited: SettingValues): SettingValues | undefined {
  const overrides: Record<string, ChartSettingValue> = {};
  for (const [key, value] of Object.entries(edited)) {
    const baseValue = base[key];
    if (baseValue !== undefined && sameSettingValue(baseValue, value)) {
      continue;
    }
    overrides[key] = value;
  }
  return undefinedWhenEmpty(overrides);
}

function changedBarStyles(base: BarStylesByStyle, edited: BarStylesByStyle): SparseBarStyles | undefined {
  const overrides: Partial<Record<BarStyle, BarStyleSettingValues>> = {};
  for (const style of BAR_STYLES) {
    const values = changedValues(base[style], edited[style]);
    if (values !== undefined) {
      overrides[style] = values;
    }
  }
  return undefinedWhenEmpty(overrides);
}

/** Only the groups `edited` changes of `base`, each by the same per-field rule. */
function changedGroups(base: ChartSettings, edited: ChartSettings): SparseGroupValues {
  return groupsOf((group) => changedValues(base[group.key], edited[group.key]));
}

/** Returns default chart settings resolved against the active theme palette. */
export function defaultChartSettings(): ChartSettings {
  const sections = barStyleSettingsByStyle();
  return {
    barStyle: DEFAULT_BAR_STYLE,
    timeZone: EXCHANGE_TIME_ZONE,
    priceBarsHidden: false,
    chartPrice: DEFAULT_CHART_PRICE,
    barStyles: everyBarStyle((style) => defaultValues(sections[style].fields)),
    ...groupDefaults(),
    indicators: [],
  };
}

export const DEFAULT_CHART_SETTINGS: ChartSettings = defaultChartSettings();

/** The stored layer, keeping the fields that fit and dropping everything this build cannot show. */
export function readChartSettingsLayer(raw: unknown): ChartSettingsLayer {
  if (!isSettingsRecord(raw)) {
    return {};
  }
  return chartSettingsLayer(
    {
      barStyle: readIf(raw.barStyle, isBarStyle),
      timeZone: readIf(raw.timeZone, isKnownTimeZoneName),
      priceBarsHidden: readIf(raw.priceBarsHidden, isBooleanValue),
      chartPrice: readIf(raw.chartPrice, isChartPrice),
      barStyles: readSparseBarStyles(raw.barStyles),
      indicators: readSavedIndicators(raw.indicators),
    },
    readGroups(raw),
  );
}

/** The default template with every layer applied in order; a later layer wins per field. */
export function resolveChartSettings(layers: readonly ChartSettingsLayer[]): ChartSettings {
  return layers.reduce(withLayer, defaultChartSettings());
}

/** Only what `edited` changes of `base`, as a layer a chart can store. */
export function chartSettingsOverrides(base: ChartSettings, edited: ChartSettings): ChartSettingsLayer {
  return chartSettingsLayer(
    {
      barStyle: base.barStyle === edited.barStyle ? undefined : edited.barStyle,
      timeZone: base.timeZone === edited.timeZone ? undefined : edited.timeZone,
      priceBarsHidden: base.priceBarsHidden === edited.priceBarsHidden ? undefined : edited.priceBarsHidden,
      chartPrice: base.chartPrice === edited.chartPrice ? undefined : edited.chartPrice,
      barStyles: changedBarStyles(base.barStyles, edited.barStyles),
      indicators: sameSavedIndicators(base.indicators, edited.indicators) ? undefined : edited.indicators,
    },
    changedGroups(base, edited),
  );
}

export function withSettingValue(
  settings: ChartSettings,
  style: BarStyle,
  key: string,
  value: ChartSettingValue,
): ChartSettings {
  const valuesOfStyle = (barStyle: BarStyle): BarStyleSettingValues => {
    const values = settings.barStyles[barStyle];
    return barStyle === style ? { ...values, [key]: value } : values;
  };
  return { ...settings, barStyles: everyBarStyle(valuesOfStyle) };
}

export function withCanvasValue(settings: ChartSettings, key: string, value: ChartSettingValue): ChartSettings {
  return { ...settings, canvas: { ...settings.canvas, [key]: value } };
}

export function withScalesValue(settings: ChartSettings, key: string, value: ChartSettingValue): ChartSettings {
  return { ...settings, scales: { ...settings.scales, [key]: value } };
}

export function withStatusLineValue(settings: ChartSettings, key: string, value: ChartSettingValue): ChartSettings {
  return { ...settings, statusLine: { ...settings.statusLine, [key]: value } };
}

export function withTradingValue(settings: ChartSettings, key: string, value: ChartSettingValue): ChartSettings {
  return { ...settings, trading: { ...settings.trading, [key]: value } };
}

export function withBarStyle(settings: ChartSettings, barStyle: BarStyle): ChartSettings {
  return { ...settings, barStyle };
}

export function withTimeZone(settings: ChartSettings, timeZone: string): ChartSettings {
  return { ...settings, timeZone };
}

/** The settings with the price this symbol's tick-built intervals are built from. */
export function withChartPrice(settings: ChartSettings, chartPrice: ChartPrice): ChartSettings {
  return { ...settings, chartPrice };
}

/** The settings with the price bars hidden or shown, which the object tree's bars row chooses. */
export function withPriceBarsHidden(settings: ChartSettings, hidden: boolean): ChartSettings {
  return { ...settings, priceBarsHidden: hidden };
}

export function withIndicators(settings: ChartSettings, indicators: readonly SavedIndicator[]): ChartSettings {
  return { ...settings, indicators };
}
