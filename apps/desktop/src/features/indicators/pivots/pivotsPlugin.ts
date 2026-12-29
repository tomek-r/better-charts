import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import {
  DEFAULT_KIND,
  DEFAULT_TIMEFRAME,
  KIND_INPUT,
  PIVOT_LINES,
  PivotsIndicator,
  TIMEFRAME_INPUT,
} from './pivotsIndicator';

/** The pivot kinds the Type drop-down offers, named the way it reads them. */
const KIND_OPTIONS = [
  { value: 'traditional', title: 'Traditional' },
  { value: 'fibonacci', title: 'Fibonacci' },
  { value: 'camarilla', title: 'Camarilla' },
];

/** The periods the levels are projected from, named the way the drop-down reads them. */
const TIMEFRAME_OPTIONS = [
  { value: 'day', title: 'Day' },
  { value: 'week', title: 'Week' },
  { value: 'month', title: 'Month' },
];

export const pivotsPlugin = {
  id: 'pivots',
  title: 'Pivot Points Standard',
  shortTitle: 'Pivots',
  pane: 'overlay',
  inputs: [
    settingInput('enum', KIND_INPUT, 'Type', DEFAULT_KIND, { options: KIND_OPTIONS }),
    settingInput('enum', TIMEFRAME_INPUT, 'Pivots Timeframe', DEFAULT_TIMEFRAME, { options: TIMEFRAME_OPTIONS }),
  ],
  styles: PIVOT_LINES.map((line) => lineStyle(line.id, line.title, line.color)),
  indicatorClass: PivotsIndicator,
} as const satisfies ChartIndicatorPlugin;
