import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import { bandStyles } from '../oscillatorBands';
import { WILLIAMS_BANDS } from '../oscillatorBandSets';
import { DEFAULT_COLOR, DEFAULT_LENGTH, PLOT_STYLE, WillrIndicator } from './willrIndicator';

export const willrPlugin = {
  id: 'willr',
  title: 'Williams %R',
  shortTitle: '%R',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH)],
  styles: [lineStyle(PLOT_STYLE, '%R', DEFAULT_COLOR), ...bandStyles(WILLIAMS_BANDS)],
  indicatorClass: WillrIndicator,
} as const satisfies ChartIndicatorPlugin;
