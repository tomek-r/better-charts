import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import { DEFAULT_TIMEFRAME, PDHL_LINES, PdhlIndicator, TIMEFRAME_INPUT } from './pdhlIndicator';

/** The periods the levels are read from, named the way the Period drop-down reads them. */
const TIMEFRAME_OPTIONS = [
  { value: 'day', title: 'Day' },
  { value: 'week', title: 'Week' },
];

export const pdhlPlugin = {
  id: 'pdhl',
  title: 'Previous Period High/Low',
  shortTitle: 'PDH/PDL',
  pane: 'overlay',
  inputs: [settingInput('enum', TIMEFRAME_INPUT, 'Period', DEFAULT_TIMEFRAME, { options: TIMEFRAME_OPTIONS })],
  styles: PDHL_LINES.map((line) => lineStyle(line.id, line.title, line.color)),
  indicatorClass: PdhlIndicator,
} as const satisfies ChartIndicatorPlugin;
