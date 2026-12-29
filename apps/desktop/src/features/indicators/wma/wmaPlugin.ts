import { WeightedClosedAverage } from '../closedAverage';
import { movingAverageIndicator, movingAveragePlugin } from '../closedAverageIndicator';

/** Pine's `ta.wma` over the indicator's source: the newest length values, weighted by how recent each is. */
export const WmaIndicator = movingAverageIndicator((length) => new WeightedClosedAverage(length), 'WMA');

export const wmaPlugin = movingAveragePlugin({
  id: 'wma',
  title: 'Moving Average Weighted',
  shortTitle: 'WMA',
  styleTitle: 'WMA',
  indicatorClass: WmaIndicator,
});
