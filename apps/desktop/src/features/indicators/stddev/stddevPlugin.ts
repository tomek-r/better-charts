import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle, sourceInput } from '../indicatorInputs';
import { DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, PLOT_STYLE, StdDevIndicator } from './stddevIndicator';

export const stddevPlugin = {
  id: 'stddev',
  title: 'Standard Deviation',
  shortTitle: 'StdDev',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH), sourceInput(DEFAULT_SOURCE)],
  styles: [lineStyle(PLOT_STYLE, 'StdDev', DEFAULT_COLOR)],
  indicatorClass: StdDevIndicator,
} as const satisfies ChartIndicatorPlugin;
