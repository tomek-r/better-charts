import { LOOKBACK_SOURCE, lookbackOscillator } from '../lookbackIndicator';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 10;
export const DEFAULT_SOURCE = LOOKBACK_SOURCE;
export const DEFAULT_COLOR = '#2962FF';

const PLOT_TITLE = 'Mom';

/** Momentum: how far the source moved from where it stood `length` bars before. */
export const MomIndicator = lookbackOscillator({
  defaultLength: DEFAULT_LENGTH,
  line: { id: PLOT_STYLE, title: PLOT_TITLE, color: DEFAULT_COLOR },
  measure: (reading) => reading.value - reading.previous,
});
