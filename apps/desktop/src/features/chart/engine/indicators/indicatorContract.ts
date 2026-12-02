import type { ISeriesApi } from 'lightweight-charts';
import type { RenderBar } from '../bars/renderBar';
import type { SettingInputDefinition, SettingValues } from '../settings/settingInputs';
import type { SettingStyleDefinition } from '../settings/settingStyles';
import type { IndicatorFrame } from './indicatorFrame';
import type { IndicatorSeriesSource } from './indicatorSeriesSource';
import type { IndicatorTickSource } from './indicatorTickSource';

/** The pane an indicator's plots are drawn in: over the price pane, or in one of its own. */
export type ChartIndicatorPane = 'overlay' | 'own';

/** What the chart offers an indicator beyond the bars it is fed; a frame from a detached indicator is dropped. */
export interface ChartIndicatorOutlet {
  /** Draws a whole frame, as a `load` result is drawn. */
  showFrame(frame: IndicatorFrame): void;
  /** Applies a live frame, as an `update` result is applied. */
  updateFrame(frame: IndicatorFrame): void;
  /** The chart's price series, for an indicator that draws what a frame cannot describe. */
  readonly priceSeries: ISeriesApi<'Candlestick'>;
  /**
   * Another timeframe's candles, read-only; undefined on a chart that cannot read one, and an indicator then
   * calculates from the bars it is given.
   */
  readonly seriesSource: IndicatorSeriesSource | undefined;
  /**
   * The chart symbol's raw ticks, read-only; undefined on a chart that cannot read them, and an indicator then
   * calculates from the bars it is given.
   */
  readonly tickSource: IndicatorTickSource | undefined;
}

/** What the history replacing the series tells an indicator: whether it is the same symbol's, whose reads stay valid. */
export interface HistoryReplacedOptions {
  /** True when the replacement kept the symbol and changed only the timeframe, so candles read of it still hold. */
  readonly sameSymbol?: boolean;
}

/**
 * An indicator attached to a chart, as the engine drives it: bars in, a frame out, nothing else.
 *
 * An indicator reads nothing but what it is given — no Tauri, no stores — and every number it
 * returns is display-only, never an order input.
 */
export interface ChartIndicator {
  /**
   * Every bar, after a history, a settings or a symbol/timeframe change: rebuilds the indicator's state
   * up to the newest bar, which is the one still forming, and returns the whole frame. `barTimeframe` is
   * the timeframe of `bars`: the chart's own, or the higher timeframe an indicator was grouped into before
   * it was loaded.
   */
  load(bars: readonly RenderBar[], settings: SettingValues, barTimeframe: string): IndicatorFrame;
  /**
   * One live bar: the forming bar again (same time: a tick) or a newer one (the forming bar closed).
   * Returns only the bars that changed: the closed bar, if any, then the forming one; a bar older than
   * the forming one changes nothing. The state stays as of the last closed bar, so a tick never leaks
   * into it; a settings change arrives as `load`.
   */
  update(bar: RenderBar, settings: SettingValues): IndicatorFrame;
  dispose?(): void;
  /** Called once before the first `load`, for an indicator that draws outside its frames or reads a series. */
  connect?(outlet: ChartIndicatorOutlet): void;
  /** Told when the user hides or shows it, for an indicator that draws outside its frames. */
  setHidden?(hidden: boolean): void;
  /**
   * Told before the `load` that follows a whole new history — another symbol, another timeframe or a
   * reconnect — and never for an older page: an indicator holding results computed for the old bars drops
   * them here, so it never draws them on the new ones. `options.sameSymbol` says those bars are of the same
   * symbol, so what was read of it stays valid.
   */
  historyReplaced?(options?: HistoryReplacedOptions): void;
  /**
   * How many bars of its own timeframe the indicator needs before its first value is right: the first history
   * request asks for that many more, so a long window does not draw empty until a second page arrives.
   */
  warmupBars?(settings: SettingValues): number;
  /** Development builds only: a read-only view of the indicator's state for the e2e suite. */
  testApi?(): unknown;
}

/**
 * The warm-up the host assumes for an indicator whose lookback it cannot know — a Pine Script or external
 * indicator, which names no `warmupBars` of its own. 600 bars cover a 200-bar EMA while staying within one
 * history page, so such an indicator still starts on values that are right.
 */
export const DEFAULT_INDICATOR_WARMUP_BARS = 600;

/**
 * How many bars of its own timeframe `indicator` needs before its first value is right: the value its own
 * `warmupBars` reports — zero included — or the host default when it names none.
 */
export function indicatorWarmupBars(indicator: ChartIndicator, settings: SettingValues): number {
  return indicator.warmupBars === undefined ? DEFAULT_INDICATOR_WARMUP_BARS : indicator.warmupBars(settings);
}

/**
 * What the engine needs to know about an indicator: its behavior, nothing about how the app
 * presents it. The app's list metadata lives in `features/indicators`.
 */
export interface ChartIndicatorDefinition {
  readonly id: string;
  readonly pane: ChartIndicatorPane;
  /** The settings the indicator offers, in the setting input kinds; omitted means none. */
  readonly inputs?: readonly SettingInputDefinition[];
  /** The per-plot style settings, stored beside the inputs; omitted means none. */
  readonly styles?: readonly SettingStyleDefinition[];
  /** The engine builds one instance per attached indicator with `new indicatorClass()`. */
  readonly indicatorClass: new () => ChartIndicator;
}
