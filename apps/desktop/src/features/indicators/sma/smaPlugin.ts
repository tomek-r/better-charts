import { movingAveragePlugin } from '../closedAverageIndicator';
import { SmaIndicator } from './smaIndicator';

export const smaPlugin = movingAveragePlugin({
  id: 'sma',
  title: 'Moving Average Simple',
  shortTitle: 'SMA',
  styleTitle: 'MA',
  indicatorClass: SmaIndicator,
});
