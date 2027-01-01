import { candleOf } from './tradingData';

/** The candle a case publishes as the chart's latest, so the chart counts as having market data. */
export const LATEST_CANDLE = candleOf({
  timeMs: 1,
  open: '1.0',
  high: '1.0',
  low: '1.0',
  close: '1.0',
  tickVolume: 1,
  spread: 0,
  realVolume: 0,
});
