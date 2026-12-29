import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput } from '../indicatorInputs';
import { stochasticStyles } from '../stochasticOscillator';
import {
  D_SMOOTHING_INPUT,
  D_TITLE,
  DEFAULT_D_SMOOTHING,
  DEFAULT_K_LENGTH,
  DEFAULT_K_SMOOTHING,
  K_LENGTH_INPUT,
  K_SMOOTHING_INPUT,
  K_TITLE,
  StochIndicator,
} from './stochIndicator';

export const stochPlugin = {
  id: 'stoch',
  title: 'Stochastic',
  shortTitle: 'Stoch',
  pane: 'own',
  inputs: [
    lengthInput(DEFAULT_K_LENGTH, { id: K_LENGTH_INPUT, title: 'K Length' }),
    lengthInput(DEFAULT_K_SMOOTHING, { id: K_SMOOTHING_INPUT, title: 'K Smoothing' }),
    lengthInput(DEFAULT_D_SMOOTHING, { id: D_SMOOTHING_INPUT, title: 'D Smoothing' }),
  ],
  styles: stochasticStyles(K_TITLE, D_TITLE),
  indicatorClass: StochIndicator,
} as const satisfies ChartIndicatorPlugin;
