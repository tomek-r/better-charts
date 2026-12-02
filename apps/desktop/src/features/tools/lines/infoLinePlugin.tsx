import type { SettingValue, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { DEFAULT_TEXT_FONT_SIZE, extendInputs, type TextInputDefaults } from '../geometry/lineSettingsSchemas';
import { drawInfoLineCard } from './infoLineCard';
import { createTwoPointLinePlugin } from './linePluginFactory';
import {
  LINE_ICON_FRAME,
  lineStyles,
  STATS_DATE_TIME_RANGE_INPUT_ID,
  STATS_PERCENT_RANGE_INPUT_ID,
  STATS_PIPS_RANGE_INPUT_ID,
  statsInputs,
  type StatsInputDefaults,
} from './lineSettings';

/** How TradingView places an info line's label: fourteen pixels, centred along the line, clear below it. */
const INFO_LINE_TEXT_DEFAULTS: TextInputDefaults = {
  fontSize: DEFAULT_TEXT_FONT_SIZE,
  hAlign: 'center',
  vAlign: 'bottom',
};

/** What TradingView's info line starts its Stats options at: every measure on, its card centred and always on. */
const INFO_LINE_STATS_DEFAULTS: StatsInputDefaults = {
  measureDefault: true,
  position: 'center',
  alwaysShown: true,
};

/**
 * The measure ids an info line stored before TradingView's Stats options renamed them, each with the id it is
 * stored under now.
 */
const RENAMED_MEASURE_IDS: ReadonlyArray<readonly [storedId: string, currentId: string]> = [
  ['showPercentRange', STATS_PERCENT_RANGE_INPUT_ID],
  ['showPipsRange', STATS_PIPS_RANGE_INPUT_ID],
  ['showDateRange', STATS_DATE_TIME_RANGE_INPUT_ID],
];

/**
 * The info line: a segment between two time-and-price anchors, with the measured card of its price change,
 * its span and its angle floating beside it. The card's rows follow TradingView's Stats switches, it stands
 * where its Stats position says and it shows always until Always show stats is turned off, and the line
 * reaches past either end the way the trend line does.
 */
export const infoLinePlugin: ChartToolPlugin<'infoLine'> = createTwoPointLinePlugin({
  id: 'infoLine',
  label: 'Info line',
  icon: {
    node: (
      <>
        <path d="M5.8 20.2 12.2 13.8" />
        <circle cx="4.5" cy="21.5" r="1.8" />
        <rect x="11.5" y="3.5" width="11.5" height="9.5" rx="1.8" />
        <path d="M14.5 6.8h5.5M14.5 9.8h3.5" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: true,
  textDefaults: INFO_LINE_TEXT_DEFAULTS,
  inputs: [...extendInputs(), ...statsInputs(INFO_LINE_STATS_DEFAULTS)],
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  upgradeSettings: upgradeInfoLineSettings,
  decorate: drawInfoLineCard,
});

/**
 * The settings an info line stored before TradingView's Stats options, under the ids it stores them under now:
 * each renamed measure keeps the value it was saved with, so an explicit false stays off, while a switch the
 * drawing never stored resolves to the value the info line starts it at. Settings that are already current
 * come back untouched, so a load can upgrade twice, and no renamed key survives the upgrade.
 */
function upgradeInfoLineSettings(stored: SettingValues): SettingValues {
  if (!Object.keys(stored).some(storesRenamedMeasureId)) {
    return stored;
  }
  const keptSettings = Object.fromEntries(Object.entries(stored).filter(([key]) => !storesRenamedMeasureId(key)));
  return { ...keptSettings, ...renamedMeasuresOf(stored) };
}

/** Whether the key is one of the measure ids an older info line stored. */
function storesRenamedMeasureId(key: string): boolean {
  return RENAMED_MEASURE_IDS.some(([storedId]) => storedId === key);
}

/** Each renamed measure's stored value, under the id it is stored under now, unless one is stored there already. */
function renamedMeasuresOf(stored: SettingValues): SettingValues {
  const renamed: Record<string, SettingValue> = {};
  for (const [storedId, currentId] of RENAMED_MEASURE_IDS) {
    const value = stored[storedId];
    if (value !== undefined && stored[currentId] === undefined) {
      renamed[currentId] = value;
    }
  }
  return renamed;
}
