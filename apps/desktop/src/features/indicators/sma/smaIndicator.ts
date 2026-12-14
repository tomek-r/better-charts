import { SimpleClosedAverage } from '../closedAverage';
import { movingAverageIndicator, type ClosedAverageIndicator } from '../closedAverageIndicator';

export { LENGTH_INPUT, SOURCE_INPUT } from '../indicatorInputs';
export { DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, DEFAULT_WIDTH, PLOT_STYLE } from '../movingAverageDefaults';

/** The specs name this indicator in a type annotation, and a factory's const carries no type of its own. */
export type SmaIndicator = ClosedAverageIndicator;

/** Pine's ta.sma over the indicator's source: the average of the newest length source values. */
export const SmaIndicator = movingAverageIndicator((length) => new SimpleClosedAverage(length), 'SMA');
