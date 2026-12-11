import { movingAveragePlugin } from '../closedAverageIndicator';
import { EmaIndicator } from './emaIndicator';

export const emaPlugin = movingAveragePlugin({
  id: 'ema',
  title: 'Moving Average Exponential',
  shortTitle: 'EMA',
  styleTitle: 'EMA',
  indicatorClass: EmaIndicator,
});
