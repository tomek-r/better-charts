import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, sourceInput } from '../indicatorInputs';
import { stochasticStyles } from '../stochasticOscillator';
import {
  D_SMOOTHING_INPUT,
  D_TITLE,
  DEFAULT_D_SMOOTHING,
  DEFAULT_K_SMOOTHING,
  DEFAULT_RSI_LENGTH,
  DEFAULT_SOURCE,
  DEFAULT_STOCH_LENGTH,
  K_SMOOTHING_INPUT,
  K_TITLE,
  RSI_LENGTH_INPUT,
  STOCH_LENGTH_INPUT,
  StochRsiIndicator,
} from './stochRsiIndicator';

export const stochRsiPlugin = {
  id: 'stochrsi',
  title: 'Stochastic RSI',
  shortTitle: 'Stoch RSI',
  pane: 'own',
  inputs: [
    lengthInput(DEFAULT_RSI_LENGTH, { id: RSI_LENGTH_INPUT, title: 'RSI Length' }),
    lengthInput(DEFAULT_STOCH_LENGTH, { id: STOCH_LENGTH_INPUT, title: 'Stochastic Length' }),
    lengthInput(DEFAULT_K_SMOOTHING, { id: K_SMOOTHING_INPUT, title: 'K Smoothing' }),
    lengthInput(DEFAULT_D_SMOOTHING, { id: D_SMOOTHING_INPUT, title: 'D Smoothing' }),
    sourceInput(DEFAULT_SOURCE),
  ],
  styles: stochasticStyles(K_TITLE, D_TITLE),
  indicatorClass: StochRsiIndicator,
} as const satisfies ChartIndicatorPlugin;
