import { LOOKBACK_SOURCE, lookbackOscillator, type LookbackReading } from '../lookbackIndicator';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 9;
export const DEFAULT_SOURCE = LOOKBACK_SOURCE;
export const DEFAULT_COLOR = '#2962FF';
export const ROC_PRECISION = 2;

const PLOT_TITLE = 'ROC';
const PERCENT = 100;

/** The change in percent of the value the lookback found first: a base of nothing leaves no change to read. */
function rateOfChangeOf(reading: LookbackReading): number {
  if (reading.previous === 0) {
    return 0;
  }
  return (PERCENT * (reading.value - reading.previous)) / reading.previous;
}

/**
 * The Rate Of Change: how far the source moved from where it stood `length` bars before, as a percentage of
 * that older value.
 */
export const RocIndicator = lookbackOscillator({
  defaultLength: DEFAULT_LENGTH,
  line: { id: PLOT_STYLE, title: PLOT_TITLE, color: DEFAULT_COLOR },
  precision: ROC_PRECISION,
  measure: rateOfChangeOf,
});
