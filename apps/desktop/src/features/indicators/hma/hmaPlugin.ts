import { HullClosedAverage, hullOuterLength } from '../closedAverage';
import { movingAverageIndicator, movingAveragePlugin } from '../closedAverageIndicator';

/**
 * The Hull moving average of the indicator's source: the longer weighted average needs its own length, and
 * the weighted average over it needs the square root of that length on top.
 */
export const HmaIndicator = movingAverageIndicator(
  (length) => new HullClosedAverage(length),
  'HMA',
  (length) => length + hullOuterLength(length),
);

export const hmaPlugin = movingAveragePlugin({
  id: 'hma',
  title: 'Hull Moving Average',
  shortTitle: 'HMA',
  styleTitle: 'HMA',
  indicatorClass: HmaIndicator,
});
