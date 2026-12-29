import { settingInput } from '../../chart/engine/settings/settingInputs';
import { channelStyles } from '../channelBandStyle';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, sourceInput } from '../indicatorInputs';
import {
  ATR_LENGTH_INPUT,
  DEFAULT_ATR_LENGTH,
  DEFAULT_LENGTH,
  DEFAULT_MULT,
  DEFAULT_SOURCE,
  DEFAULT_USE_EXP,
  KeltnerIndicator,
  MULT_INPUT,
  USE_EXP_INPUT,
} from './keltnerIndicator';

export const keltnerPlugin = {
  id: 'keltner',
  title: 'Keltner Channels',
  shortTitle: 'KC',
  pane: 'overlay',
  inputs: [
    lengthInput(DEFAULT_LENGTH),
    sourceInput(DEFAULT_SOURCE),
    settingInput('float', MULT_INPUT, 'Multiplier', DEFAULT_MULT, { minValue: 0.001, maxValue: 50, step: 0.1 }),
    settingInput('bool', USE_EXP_INPUT, 'Use Exponential MA', DEFAULT_USE_EXP),
    lengthInput(DEFAULT_ATR_LENGTH, { id: ATR_LENGTH_INPUT, title: 'ATR Length' }),
  ],
  styles: channelStyles(),
  indicatorClass: KeltnerIndicator,
} as const satisfies ChartIndicatorPlugin;
