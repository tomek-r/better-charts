import { WilderClosedAverage } from '../closedAverage';
import { movingAverageIndicator, movingAveragePlugin } from '../closedAverageIndicator';

/**
 * The smoothed moving average of the indicator's source — Pine's `ta.rma`: the first length values seed the
 * mean and every value after them leans on the mean before it. The mean keeps a share of its seed forever,
 * so three windows of source values smooth that seed's bias away.
 */
export const SmmaIndicator = movingAverageIndicator(
  (length) => new WilderClosedAverage(length),
  'SMMA',
  (length) => length * 3,
);

export const smmaPlugin = movingAveragePlugin({
  id: 'smma',
  title: 'Smoothed Moving Average',
  shortTitle: 'SMMA',
  styleTitle: 'SMMA',
  indicatorClass: SmmaIndicator,
});
