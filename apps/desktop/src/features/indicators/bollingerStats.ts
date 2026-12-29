import { windowMean, windowPopulationStdev } from './windowStats';

/** What a Bollinger window measures: the line its bands centre on, and how far out each band sits. */
export interface BollingerStats {
  readonly basis: number;
  /** `mult` population deviations of the window: the distance from the basis to either band. */
  readonly deviation: number;
}

/**
 * The basis and the band offset of a window: the basis averages its values and the bands sit `mult`
 * population deviations away from it, the way Pine's `ta.stdev` measures one.
 */
export function bollingerStatsOf(values: readonly number[], mult: number): BollingerStats {
  const basis = windowMean(values);
  return { basis, deviation: mult * windowPopulationStdev(values, basis) };
}
