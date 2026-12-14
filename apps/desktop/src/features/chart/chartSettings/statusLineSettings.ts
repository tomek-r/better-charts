import {
  DEFAULT_STATUS_LINE_APPEARANCE,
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

/** The Status line tab's rows; every default is the appearance the chart starts with. */
export const STATUS_LINE_SETTINGS: readonly SettingsSectionFields[] = [
  {
    title: INSTRUMENT_SECTION,
    fields: [
      settingField('checkbox', 'title', 'Title', DEFAULT_STATUS_LINE_APPEARANCE.title),
      settingField('choice', 'titleFormat', 'Title format', DEFAULT_STATUS_LINE_APPEARANCE.titleFormat, {
        options: TITLE_FORMAT_OPTIONS,
      }),
      settingField('checkbox', 'marketStatus', 'Open market status', DEFAULT_STATUS_LINE_APPEARANCE.marketStatus),
      settingField('checkbox', 'chartValues', 'Chart values', DEFAULT_STATUS_LINE_APPEARANCE.chartValues),
      settingField('checkbox', 'barChange', 'Bar change values', DEFAULT_STATUS_LINE_APPEARANCE.barChange),
      settingField('checkbox', 'volume', 'Volume', DEFAULT_STATUS_LINE_APPEARANCE.volume),
      settingField('checkbox', 'lastDayChange', 'Last day change values', DEFAULT_STATUS_LINE_APPEARANCE.lastDayChange),
    ],
  },
  {
    title: INDICATORS_SECTION,
    fields: [
      settingField('checkbox', 'indicatorTitles', 'Titles', DEFAULT_STATUS_LINE_APPEARANCE.indicatorTitles),
      settingField('checkbox', 'indicatorInputs', 'Inputs', DEFAULT_STATUS_LINE_APPEARANCE.indicatorInputs),
      settingField('checkbox', 'indicatorValues', 'Values', DEFAULT_STATUS_LINE_APPEARANCE.indicatorValues),
      settingField('toggledColor', 'background', 'Background', DEFAULT_STATUS_LINE_APPEARANCE.background),
    ],
  },
];

/**
 * Whether the indicator rows are collapsed to their count: saved with the status line settings, like the
 * rows above, but the tab draws no row for it because the legend's own chevron is what edits it.
 */
const INDICATOR_LEGEND_COLLAPSED_FIELD = settingField(
  'checkbox',
  'indicatorLegendCollapsed',
  'Indicator legend collapsed',
  DEFAULT_STATUS_LINE_APPEARANCE.indicatorLegendCollapsed,
);

/** Every status line field storage reads and writes: the rows the tab draws, then the chevron's own. */
export function statusLineFields(): ChartSettingField[] {
  return [...STATUS_LINE_SETTINGS.flatMap((section) => section.fields), INDICATOR_LEGEND_COLLAPSED_FIELD];
}
