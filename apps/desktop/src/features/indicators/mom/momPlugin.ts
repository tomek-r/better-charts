import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle, sourceInput } from '../indicatorInputs';
import { zeroLevelStyle } from '../oscillatorBands';
import { DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, MomIndicator, PLOT_STYLE } from './momIndicator';

export const momPlugin = {
  id: 'mom',
  title: 'Momentum',
  shortTitle: 'Mom',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH), sourceInput(DEFAULT_SOURCE)],
  styles: [lineStyle(PLOT_STYLE, 'Mom', DEFAULT_COLOR), zeroLevelStyle()],
  indicatorClass: MomIndicator,
} as const satisfies ChartIndicatorPlugin;
