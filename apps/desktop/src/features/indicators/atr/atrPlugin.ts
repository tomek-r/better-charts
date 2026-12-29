import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { MOVING_AVERAGE_KINDS } from '../closedAverage';
import { lengthInput, lineStyle } from '../indicatorInputs';
import {
  AtrIndicator,
  DEFAULT_COLOR,
  DEFAULT_LENGTH,
  DEFAULT_SMOOTHING,
  PLOT_STYLE,
  SMOOTHING_INPUT,
} from './atrIndicator';

/** The Smoothing drop-down offers every average the app builds, each named the way Pine names it. */
const SMOOTHING_OPTIONS = MOVING_AVERAGE_KINDS.map((smoothing) => ({ value: smoothing, title: smoothing }));

export const atrPlugin = {
  id: 'atr',
  title: 'Average True Range',
  shortTitle: 'ATR',
  pane: 'own',
  inputs: [
    lengthInput(DEFAULT_LENGTH),
    settingInput('enum', SMOOTHING_INPUT, 'Smoothing', DEFAULT_SMOOTHING, { options: SMOOTHING_OPTIONS }),
  ],
  styles: [lineStyle(PLOT_STYLE, 'ATR', DEFAULT_COLOR)],
  indicatorClass: AtrIndicator,
} as const satisfies ChartIndicatorPlugin;
