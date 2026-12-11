import { ExponentialClosedAverage } from '../closedAverage';
import { movingAverageIndicator } from '../closedAverageIndicator';

export { DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, DEFAULT_WIDTH, PLOT_STYLE } from '../movingAverageDefaults';
export { LENGTH_INPUT, SOURCE_INPUT } from '../indicatorInputs';

/**
 * Pine's ta.ema over the indicator's source: the first length source values seed the average and the
 * weight 2 / (length + 1) smooths from there, on the state as of the last closed bar. An EMA keeps a
 * share of its seed forever, so three windows smooth that seed's bias away.
 */
export const EmaIndicator = movingAverageIndicator(
  (length) => new ExponentialClosedAverage(length),
  'EMA',
  (length) => length * 3,
);
