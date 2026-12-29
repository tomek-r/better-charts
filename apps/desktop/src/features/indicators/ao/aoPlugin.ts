import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import { zeroLevelStyle } from '../oscillatorBands';
import {
  AoIndicator,
  DEFAULT_FAST_LENGTH,
  DEFAULT_GROW_COLOR,
  DEFAULT_SLOW_LENGTH,
  FAST_LENGTH_INPUT,
  PLOT_STYLE,
  SLOW_LENGTH_INPUT,
} from './aoIndicator';

export const aoPlugin = {
  id: 'ao',
  title: 'Awesome Oscillator',
  shortTitle: 'AO',
  pane: 'own',
  inputs: [
    lengthInput(DEFAULT_FAST_LENGTH, { id: FAST_LENGTH_INPUT, title: 'Fast Length' }),
    lengthInput(DEFAULT_SLOW_LENGTH, { id: SLOW_LENGTH_INPUT, title: 'Slow Length' }),
  ],
  styles: [lineStyle(PLOT_STYLE, 'AO', DEFAULT_GROW_COLOR), zeroLevelStyle()],
  indicatorClass: AoIndicator,
} as const satisfies ChartIndicatorPlugin;
