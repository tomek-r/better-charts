import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import {
  DEFAULT_COLOR,
  DEFAULT_INCREMENT,
  DEFAULT_MAXIMUM,
  DEFAULT_START,
  INCREMENT_INPUT,
  MAXIMUM_INPUT,
  PLOT_STYLE,
  ParabolicSarIndicator,
  START_INPUT,
} from './psarIndicator';

const STEP_BOUNDS = { minValue: 0.0001, maxValue: 10 };

export const psarPlugin = {
  id: 'psar',
  title: 'Parabolic SAR',
  shortTitle: 'SAR',
  pane: 'overlay',
  inputs: [
    settingInput('float', START_INPUT, 'Start', DEFAULT_START, { ...STEP_BOUNDS, step: 0.01 }),
    settingInput('float', INCREMENT_INPUT, 'Increment', DEFAULT_INCREMENT, { ...STEP_BOUNDS, step: 0.01 }),
    settingInput('float', MAXIMUM_INPUT, 'Max Value', DEFAULT_MAXIMUM, { ...STEP_BOUNDS, step: 0.01 }),
  ],
  styles: [lineStyle(PLOT_STYLE, 'SAR', DEFAULT_COLOR)],
  indicatorClass: ParabolicSarIndicator,
} as const satisfies ChartIndicatorPlugin;
