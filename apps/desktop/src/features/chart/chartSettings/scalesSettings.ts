import { palette } from '../../../shared/theme/palette';
import {
  BID_ASK_DRAWING_MODE_LABELS,
  LAST_PRICE_MODES,
  PRICE_SCALE_MODES,
  SCALE_BUTTON_MODES,
  type ChartPriceScaleMode,
  type LastPriceMode,
  type ScaleButtonsMode,
} from '../engine/surface/chartScalesAppearance';
import {
  CHART_DATE_FORMATS,
  CHART_HOUR_FORMATS,
  type ChartDateFormat,
  type ChartHourFormat,
} from '../timeZone/chartTimeFormat';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';

type ScalesSettingsSection = SettingsSectionFields;

const SCALE_MODE_LABELS: Readonly<Record<ScaleButtonsMode, string>> = {
  mouseOver: 'Visible on mouse over',
  always: 'Always visible',
  hidden: 'Hidden',
};

const SCALE_MODE_BUTTONS_FIELD = settingField('choice', 'scaleModeButtons', 'Scale modes (A and L)', 'mouseOver', {
  options: SCALE_BUTTON_MODES.map((mode) => ({ value: mode, label: SCALE_MODE_LABELS[mode] })),
});

const COUNTDOWN_FIELD = settingField('checkbox', 'countdown', 'Countdown to bar close', true);

// The pointer label writes the weekday today, so the labels the app writes start with it on.
const DAY_OF_WEEK_FIELD = settingField('checkbox', 'dayOfWeek', 'Day of week on labels', true);

const DATE_FORMAT_LABELS: Readonly<Record<ChartDateFormat, string>> = {
  dayMonthYear: "29 Sep '97",
  dayMonthNumeric: '29/09/97',
  monthDayNumeric: '09/29/97',
  iso: '1997-09-29',
};

const DATE_FORMAT_FIELD = settingField('choice', 'dateFormat', 'Date format', 'dayMonthYear', {
  options: CHART_DATE_FORMATS.map((format) => ({ value: format, label: DATE_FORMAT_LABELS[format] })),
});

const HOUR_FORMAT_LABELS: Readonly<Record<ChartHourFormat, string>> = { h24: '24-hours', h12: '12-hours' };

const HOUR_FORMAT_FIELD = settingField('choice', 'hourFormat', 'Time hours format', 'h24', {
  options: CHART_HOUR_FORMATS.map((format) => ({ value: format, label: HOUR_FORMAT_LABELS[format] })),
});

const PRICE_SCALE_FIELDS: readonly ChartSettingField[] = [SCALE_MODE_BUTTONS_FIELD];

const TIME_SCALE_FIELDS: readonly ChartSettingField[] = [DAY_OF_WEEK_FIELD, DATE_FORMAT_FIELD, HOUR_FORMAT_FIELD];

/** The names the last price is offered under: MT5's own drawing, then the four drawings Bid and ask offers. */
const LAST_PRICE_LABELS: Readonly<Record<LastPriceMode, string>> = {
  followMt5: 'Follow MT5',
  ...BID_ASK_DRAWING_MODE_LABELS,
};

/** The last price modes the colour row is offered for: every mode but the one that draws nothing. */
const LAST_PRICE_COLOUR_MODES: LastPriceMode[] = LAST_PRICE_MODES.filter((mode) => mode !== 'hidden');

/** The mode an older build stored as 'always', which drew the line and the label together, and what it is now. */
const RENAMED_LAST_PRICE_VALUES: ReadonlyMap<string, string> = new Map([['always', 'lineAndLabel']]);

const LAST_PRICE_FIELD = settingField('choice', 'lastPrice', 'Last price', 'followMt5', {
  options: LAST_PRICE_MODES.map((mode) => ({ value: mode, label: LAST_PRICE_LABELS[mode] })),
  renamedValues: RENAMED_LAST_PRICE_VALUES,
});

function priceLabelsFields(): readonly ChartSettingField[] {
  // The bid line matches down candles (red) and the ask line matches up candles (teal). The last price
  // keeps its colour as a field of its own, so choosing a mode never pins the colour.
  return [
    COUNTDOWN_FIELD,
    settingField('quoteLines', 'bidAsk', 'Bid and ask', {
      mode: 'lineAndLabel',
      bid: palette.down,
      ask: palette.up,
    }),
    LAST_PRICE_FIELD,
    settingField('color', 'lastPriceColor', 'Last price colour', palette.textTertiary, {
      visibleWhen: { key: 'lastPrice', values: LAST_PRICE_COLOUR_MODES },
    }),
  ];
}

/** Returns the Scales and lines tab sections with defaults resolved against the active theme palette. */
export function scalesSettingsSections(): readonly ScalesSettingsSection[] {
  return [
    { title: 'Price scale', fields: PRICE_SCALE_FIELDS },
    { title: 'Price labels & lines', fields: priceLabelsFields() },
    { title: 'Time scale', fields: TIME_SCALE_FIELDS },
  ];
}

/** What the Scales and lines tab draws: the price scale, the labels and lines it draws, and the time scale. */
export const SCALES_SETTINGS: readonly ScalesSettingsSection[] = scalesSettingsSections();

const PRICE_SCALE_MODE_LABELS: Readonly<Record<ChartPriceScaleMode, string>> = {
  regular: 'Regular',
  logarithmic: 'Logarithmic',
};

const PRICE_SCALE_MODE_FIELD = settingField('choice', 'priceScaleMode', 'Scale type', 'regular', {
  options: PRICE_SCALE_MODES.map((mode) => ({ value: mode, label: PRICE_SCALE_MODE_LABELS[mode] })),
});

const INVERT_SCALE_FIELD = settingField('checkbox', 'invertScale', 'Invert scale', false);

const SYMBOL_NAME_LABEL_FIELD = settingField('checkbox', 'symbolNameLabel', 'Symbol name label', false);

/**
 * The price scale's shape and the symbol tag: saved with the scales settings, like the rows above, but
 * offered only by the gear's Scales and lines menu, never by the dialog's Scales and lines tab.
 */
export const SCALES_AND_LINES_MENU_FIELDS: readonly ChartSettingField[] = [
  PRICE_SCALE_MODE_FIELD,
  INVERT_SCALE_FIELD,
  SYMBOL_NAME_LABEL_FIELD,
];

/** Every scales field storage reads and writes: the sections the dialog draws, then the gear menu's fields. */
export function scalesFields(): readonly ChartSettingField[] {
  return [...scalesSettingsSections().flatMap((section) => section.fields), ...SCALES_AND_LINES_MENU_FIELDS];
}
