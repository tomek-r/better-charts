import { palette } from '../../../../shared/theme/palette';
import { SECONDS_PER_DAY } from '../../../../shared/time/units';
import type { BarSeriesController, LegendBar } from '../bars/barSeriesController';
import type { RenderBar } from '../bars/renderBar';
import type { IndicatorSeriesSource } from '../indicators/indicatorSeriesSource';
import type { HoveredBar } from './hoveredBar';
import { effectiveLegendBackground, readableLegendValueColor } from './legendColorContrast';
import { barChangeReference, formatPriceChange, formatVolume, previousDayClose } from './legendValues';
import { OhlcLegend } from './ohlcLegend';
import { PreviousDailyClose } from './previousDailyClose';
import {
  DEFAULT_STATUS_LINE_APPEARANCE,
  statusLineTitle,
  type ChartStatusLineAppearance,
} from './statusLineAppearance';

const STATUS_LINE_BACKGROUND_VARIABLE = '--chart-status-line-background';
const MARKET_STATUS_ON = 'on';
const MARKET_STATUS_OFF = 'off';

/** The last day change as the line writes it: its text, and the bar style's colour for its direction. */
interface DayChange {
  readonly text: string;
  readonly color: string | null;
}

/** The previous-day close a scan of the time bars produced, and the bars it was read from. */
interface DayCloseScan {
  readonly bars: readonly RenderBar[];
  readonly barCount: number;
  readonly lastDay: number;
  readonly close: number | null;
}

type StatusLineBars = Pick<
  BarSeriesController,
  'legendBar' | 'pricePrecision' | 'bars' | 'intervalSeconds' | 'isTickBars' | 'directionColor'
> & {
  directionBorderColor?: BarSeriesController['directionBorderColor'];
};

/**
 * Keeps the OHLC line on the bar under the pointer: the hovered bar reports the bar its time belongs to,
 * and the legend prints that bar's values.
 */
export class OhlcReadout {
  private readonly legend: OhlcLegend;
  private readonly hoveredBar: HoveredBar;
  private readonly stopFollowingHover: () => void;
  /** The host's daily candle close, which only a chart of tick bars needs and only with a bridge. */
  private readonly previousDailyClose: PreviousDailyClose | null;
  private appearance = DEFAULT_STATUS_LINE_APPEARANCE;
  private description: string | undefined;
  private lastDayChange: DayChange | null = null;
  /** The last scan of the time bars, kept while a forming-bar tick leaves those bars on the same broker day. */
  private dayCloseScan: DayCloseScan | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly bars: StatusLineBars,
    hoveredBar: HoveredBar,
    private readonly symbol: () => string,
    seriesSource?: IndicatorSeriesSource,
    private readonly canvasBackground: () => string = () => palette.overlay,
  ) {
    this.legend = new OhlcLegend(host);
    this.hoveredBar = hoveredBar;
    this.stopFollowingHover = hoveredBar.subscribe(() => this.writeLine());
    this.previousDailyClose =
      seriesSource === undefined ? null : new PreviousDailyClose(seriesSource, () => this.refresh());
  }

  container(): HTMLElement {
    return this.legend.container();
  }

  setAppearance(appearance: ChartStatusLineAppearance): void {
    this.appearance = appearance;
    this.legend.container().dataset.marketStatus = appearance.marketStatus ? MARKET_STATUS_ON : MARKET_STATUS_OFF;
    this.applyBackground(appearance.background);
    this.refresh();
  }

  setSymbolDescription(description: string | undefined): void {
    this.description = description;
    this.refresh();
  }

  /** Recomputes what the bars decide, then writes the line for the bar the pointer is over. */
  refresh(): void {
    this.lastDayChange = this.dayChangeOf(this.bars.pricePrecision);
    this.writeLine();
  }

  /**
   * The last day change compares the newest loaded bar with the close of the newest bar of an earlier
   * broker day, so it never follows the hovered bar; it is computed when the bars change and kept for the
   * moves between them.
   */
  private dayChangeOf(digits: number): DayChange | null {
    const series = this.bars.bars;
    const lastBar: RenderBar | undefined = series[series.length - 1];
    const reference = this.dayChangeReference(lastBar);
    if (lastBar === undefined || reference === null) {
      return null;
    }
    const rising = lastBar.close >= reference;
    return {
      text: formatPriceChange(lastBar.close, reference, digits),
      color: readableLegendValueColor(
        this.bars.directionColor(rising),
        this.legendBackground(),
        this.bars.directionBorderColor?.(rising) ?? null,
      ),
    };
  }

  private legendBackground(): string {
    return effectiveLegendBackground(this.canvasBackground(), this.appearance.background);
  }

  /**
   * A chart of time bars finds the previous day close among its own bars; a chart of tick bars rarely holds
   * a bar of the previous day, so it reads the host's daily candle. The read only runs while the day change
   * is shown, there are bars and the symbol is known.
   */
  private dayChangeReference(lastBar: RenderBar | undefined): number | null {
    if (!this.bars.isTickBars) {
      this.previousDailyClose?.release();
      return this.timeBarDayClose();
    }
    const symbol = this.symbol();
    if (!this.appearance.lastDayChange || lastBar === undefined || symbol === '') {
      this.previousDailyClose?.release();
      return null;
    }
    return this.previousDailyClose?.closeBefore(symbol, lastBar.time) ?? null;
  }

  /**
   * The close before the last time bar's broker day, scanned once per set of bars: a tick on the forming bar
   * keeps the array, its length and the last bar's day, so the whole history is not walked on every tick.
   */
  private timeBarDayClose(): number | null {
    const bars = this.bars.bars;
    const lastBar = bars[bars.length - 1];
    if (lastBar === undefined) {
      this.dayCloseScan = null;
      return null;
    }
    const lastDay = Math.floor(lastBar.time / SECONDS_PER_DAY);
    const scan = this.dayCloseScan;
    if (scan !== null && scan.bars === bars && scan.barCount === bars.length && scan.lastDay === lastDay) {
      return scan.close;
    }
    const close = previousDayClose(bars, this.bars.intervalSeconds);
    this.dayCloseScan = { bars, barCount: bars.length, lastDay, close };
    return close;
  }

  private writeLine(): void {
    const { appearance } = this;
    const digits = this.bars.pricePrecision;
    const shown = this.bars.legendBar(this.hoveredBar.index());
    this.legend.apply({
      title: appearance.title ? statusLineTitle(appearance.titleFormat, this.symbol(), this.description) : null,
      bar: shown?.bar,
      digits,
      chartValues: appearance.chartValues,
      valueColor: readableLegendValueColor(
        shown?.bodyColor ?? null,
        this.legendBackground(),
        shown?.borderColor ?? null,
      ),
      barChange: this.barChangeOf(shown, digits),
      volume: appearance.volume && shown ? formatVolume(shown.bar.volume) : null,
      lastDayChange: appearance.lastDayChange ? this.lastDayChange : null,
    });
  }

  private barChangeOf(shown: LegendBar | undefined, digits: number): string | null {
    if (!this.appearance.barChange || shown === undefined) {
      return null;
    }
    const reference = barChangeReference(shown.bar, shown.previous);
    return formatPriceChange(shown.bar.close, reference, digits);
  }

  private applyBackground(background: ChartStatusLineAppearance['background']): void {
    if (background.visible) {
      this.host.style.setProperty(STATUS_LINE_BACKGROUND_VARIABLE, background.color);
      return;
    }
    this.host.style.removeProperty(STATUS_LINE_BACKGROUND_VARIABLE);
  }

  destroy(): void {
    this.stopFollowingHover();
    this.previousDailyClose?.destroy();
    this.legend.destroy();
  }
}
