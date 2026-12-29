import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { backgroundStyle, lineStyle, sourceInput } from '../indicatorInputs';
import {
  ANCHOR_INPUT,
  BAND_BACKGROUND_COLOR,
  BAND_COLOR,
  BAND_MULT_INPUT,
  BACKGROUND_STYLE,
  DEFAULT_ANCHOR,
  DEFAULT_BAND_MULT,
  DEFAULT_SOURCE,
  LOWER_STYLE,
  LOWER_TITLE,
  UPPER_STYLE,
  UPPER_TITLE,
  VWAP_COLOR,
  VWAP_STYLE,
  VWAP_TITLE,
  VwapIndicator,
} from './vwapIndicator';

/** The periods a session average can start over on, named the way the drop-down reads. */
const ANCHOR_OPTIONS = [
  { value: 'day', title: 'Session' },
  { value: 'week', title: 'Week' },
  { value: 'month', title: 'Month' },
];

export const vwapPlugin = {
  id: 'vwap',
  title: 'Volume Weighted Average Price',
  shortTitle: 'VWAP',
  pane: 'overlay',
  inputs: [
    settingInput('enum', ANCHOR_INPUT, 'Anchor Period', DEFAULT_ANCHOR, { options: ANCHOR_OPTIONS }),
    sourceInput(DEFAULT_SOURCE),
    settingInput('float', BAND_MULT_INPUT, 'Bands Multiplier', DEFAULT_BAND_MULT, {
      minValue: 0,
      maxValue: 50,
      step: 0.1,
    }),
  ],
  styles: [
    lineStyle(VWAP_STYLE, VWAP_TITLE, VWAP_COLOR),
    lineStyle(UPPER_STYLE, UPPER_TITLE, BAND_COLOR),
    lineStyle(LOWER_STYLE, LOWER_TITLE, BAND_COLOR),
    backgroundStyle(BACKGROUND_STYLE, BAND_BACKGROUND_COLOR),
  ],
  indicatorClass: VwapIndicator,
} as const satisfies ChartIndicatorPlugin;
