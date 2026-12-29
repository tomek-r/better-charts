import type { IChartApi } from 'lightweight-charts';
import type { Candle } from '../../../../shared/bridge/types';
import type { BarSeriesController } from '../bars/barSeriesController';
import type { ChartTypeBarSource } from '../bars/chartTypeBars';
import { PointerCandleHold } from '../bars/pointerCandleHold';
import type { ViewportController } from '../viewport/viewportController';
import { LiveBarController } from './liveBarController';

/** What the chart's live bars draw on, and who hears about the candles they draw. */
export interface ChartLiveBarsDeps {
  readonly chart: IChartApi;
  readonly data: BarSeriesController;
  readonly view: ViewportController;
  /** Read on every live candle: a destroyed chart draws none. */
  readonly isDisposed: () => boolean;
  /** The pane back to its end anchor, which a live bar drawn past it reaches for. */
  readonly resetView: () => void;
  /**
   * Told once the bars changed, so the readouts, the overlays and the tools catch up; `appended` is false when
   * the live bar rewrote the newest bar in place.
   */
  readonly barsChanged: (appended?: boolean) => void;
  /** Told once a live bar changed, so the indicators follow it. */
  readonly liveBarChanged: () => void;
}

/**
 * The chart's live candles: each one lands on the series the bar style draws with — the chart type's own while one
 * is the style, the live bar otherwise — and the count of them is the chart's own record of what it took.
 */
export class ChartLiveBars {
  private readonly hold: PointerCandleHold;
  private readonly bar: LiveBarController;
  private updates = 0;

  constructor(
    host: HTMLDivElement,
    private readonly chartTypeBars: ChartTypeBarSource,
    deps: ChartLiveBarsDeps,
  ) {
    this.hold = new PointerCandleHold(host, (candle) => this.update(candle));
    this.bar = new LiveBarController(deps.chart, deps.data, deps.view, this.hold, {
      isDisposed: deps.isDisposed,
      resetView: deps.resetView,
      barsChanged: (appended) => {
        deps.barsChanged(appended);
        deps.liveBarChanged();
      },
    });
  }

  /** The live bar, to which the chart type's bars hand the candles back when its style leaves them. */
  get liveBar(): LiveBarController {
    return this.bar;
  }

  /** Draws `candle` as the bar its style draws it with, and counts the candles the chart took. */
  update(candle: Candle): void {
    this.updates += 1;
    if (this.chartTypeBars.update(candle)) {
      return;
    }
    this.bar.apply(candle);
  }

  /** How many candles the chart has taken since it opened. */
  updateCount(): number {
    return this.updates;
  }

  /** Drops the candle held for the live bar, which belongs to the series it was held for. */
  discardHeld(): void {
    this.hold.discard();
  }

  destroy(): void {
    this.hold.destroy();
  }
}
