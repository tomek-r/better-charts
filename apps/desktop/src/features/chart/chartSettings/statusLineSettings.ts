import {
  defaultStatusLineAppearance,
  STATUS_LINE_TITLE_FORMATS,
  type StatusLineTitleFormat,
} from '../engine/legend/statusLineAppearance';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';

const TITLE_FORMAT_LABELS: Record<StatusLineTitleFormat, string> = {
  name: 'Name',
  symbol: 'Symbol',
  symbolAndName: 'Symbol and name',
};

const TITLE_FORMAT_OPTIONS = STATUS_LINE_TITLE_FORMATS.map((value) => ({ value, label: TITLE_FORMAT_LABELS[value] }));

const INSTRUMENT_SECTION = 'Instrument';
const INDICATORS_SECTION = 'Indicators';

function instrumentFields(): readonly ChartSettingField[] {
  const defaults = defaultStatusLineAppearance();
  return [
    settingField('checkbox', 'title', 'Title', defaults.title),
    settingField('choice', 'titleFormat', 'Title format', defaults.titleFormat, {
      options: TITLE_FORMAT_OPTIONS,
    }),
    settingField('checkbox', 'marketStatus', 'Open market status', defaults.marketStatus),
    settingField('checkbox', 'chartValues', 'Chart values', defaults.chartValues),
    settingField('checkbox', 'barChange', 'Bar change values', defaults.barChange),
    settingField('checkbox', 'volume', 'Volume', defaults.volume),
    settingField('checkbox', 'lastDayChange', 'Last day change values', defaults.lastDayChange),
  ];
}

function indicatorFields(): readonly ChartSettingField[] {
  const defaults = defaultStatusLineAppearance();
  return [
    settingField('checkbox', 'indicatorTitles', 'Titles', defaults.indicatorTitles),
    settingField('checkbox', 'indicatorInputs', 'Inputs', defaults.indicatorInputs),
    settingField('checkbox', 'indicatorValues', 'Values', defaults.indicatorValues),
    settingField('toggledColor', 'background', 'Background', defaults.background),
  ];
}

const STATIC_INSTRUMENT_FIELDS: readonly ChartSettingField[] = instrumentFields();

/** Returns the Status line tab's sections with defaults resolved against the active theme palette. */
export function statusLineSettingsSections(): readonly SettingsSectionFields[] {
  return [
    { title: INSTRUMENT_SECTION, fields: STATIC_INSTRUMENT_FIELDS },
    { title: INDICATORS_SECTION, fields: indicatorFields() },
  ];
}

/** The Status line tab's rows; every default is the appearance the chart starts with. */
export const STATUS_LINE_SETTINGS: readonly SettingsSectionFields[] = statusLineSettingsSections();

/**
 * Whether the indicator rows are collapsed to their count: saved with the status line settings, like the
 * rows above, but the tab draws no row for it because the legend's own chevron is what edits it.
 */
const INDICATOR_LEGEND_COLLAPSED_FIELD = settingField(
  'checkbox',
  'indicatorLegendCollapsed',
  'Indicator legend collapsed',
  defaultStatusLineAppearance().indicatorLegendCollapsed,
);

/** Every status line field storage reads and writes: the rows the tab draws, then the chevron's own. */
export function statusLineFields(): ChartSettingField[] {
  return [...statusLineSettingsSections().flatMap((section) => section.fields), INDICATOR_LEGEND_COLLAPSED_FIELD];
}
