import { customSeriesDefaultOptions, type CustomSeriesOptions } from 'lightweight-charts';
import { candleSeriesColors, defaultCandleAppearance, type CandleSeriesColors } from '../../bars/candleAppearance';

/**
 * What the volume candle series is drawn with: the library's custom series options, its candle colours and how
 * far the quietest visible bar's body narrows against the busiest bar of the visible window.
 */
export type VolumeCandlesOptions = CustomSeriesOptions &
  CandleSeriesColors & {
    /** From 0, every body at the full width, to 1, the quietest visible bar at the narrowest body. */
    readonly widthSensitivity: number;
  };

/** The width sensitivity a series starts on: 80 %, the settings default, which leaves the quietest bar a fifth. */
const DEFAULT_WIDTH_SENSITIVITY = 0.8;

/** Returns default volume candle options resolved against the active theme palette. */
export function defaultVolumeCandlesOptions(): VolumeCandlesOptions {
  return {
    ...customSeriesDefaultOptions,
    ...candleSeriesColors(defaultCandleAppearance()),
    widthSensitivity: DEFAULT_WIDTH_SENSITIVITY,
  };
}

/** The options a volume candle series starts on: the library's defaults, painted as default candles are. */
export const VOLUME_CANDLES_DEFAULT_OPTIONS: VolumeCandlesOptions = defaultVolumeCandlesOptions();
