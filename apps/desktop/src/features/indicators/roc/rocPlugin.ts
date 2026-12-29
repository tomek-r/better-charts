import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle, sourceInput } from '../indicatorInputs';
import { zeroLevelStyle } from '../oscillatorBands';
import { DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, PLOT_STYLE, RocIndicator } from './rocIndicator';

export const rocPlugin = {
  id: 'roc',
  title: 'Rate Of Change',
  shortTitle: 'ROC',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH), sourceInput(DEFAULT_SOURCE)],
  styles: [lineStyle(PLOT_STYLE, 'ROC', DEFAULT_COLOR), zeroLevelStyle()],
  indicatorClass: RocIndicator,
} as const satisfies ChartIndicatorPlugin;
