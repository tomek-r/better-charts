import type { ChartOverlayState } from '../surface/buildChartPlugins';
import {
  DEFAULT_TRADING_DISPLAY_OPTIONS,
  sameTradingDisplayOptions,
  type TradingDisplayOptions,
} from './tradingDisplayOptions';

/** What the trading marks need of the chart around them: the state they write, its lifetime and its repaint. */
export interface TradingMarksChart {
  /** The marks' state as the chart's overlays hold it: the account's positions and the staged draft order. */
  readonly overlayState: Pick<ChartOverlayState, 'positions' | 'staged'>;
  isRemoved(): boolean;
  /** Called once the marks changed, so the chart redraws what it shows of them. */
  displayChanged(): void;
}

/**
 * The account's trading as the chart draws it: the display options the settings asked for and whether every
 * mark is hidden at once, written onto the positions and the staged draft order.
 */
export class TradingMarksDisplay {
  /** The options the settings asked for; hiding every mark keeps them for showing it again. */
  private displayOptions: TradingDisplayOptions = DEFAULT_TRADING_DISPLAY_OPTIONS;
  /** Whether every mark is hidden at once; the settings' own positions and orders switch stays as it was. */
  private marksHidden = false;

  constructor(private readonly chart: TradingMarksChart) {}

  /**
   * Sets what the chart shows of the account's trading: the position and order groups, the controls they
   * reveal, the P&L they label and the price lines' width, which the Trading tab of the settings chooses.
   * The staged draft's rows follow the same settings, so the draft reads like the positions beside it; the
   * options are kept so `setMarksHidden` can hide the marks without losing them.
   */
  setOptions(options: TradingDisplayOptions): void {
    this.displayOptions = options;
    this.applyOptions();
  }

  /**
   * Hides or shows every trading mark at once, on top of the settings' own `positionsAndOrders` switch,
   * which is left untouched: the chart draws no position or order while they are hidden, while a staged
   * draft order does not read that switch and stays visible.
   */
  setMarksHidden(hidden: boolean): void {
    this.marksHidden = hidden;
    this.applyOptions();
  }

  /** Shows the asked options on the positions and the staged draft, with the marks hidden while they are. */
  private applyOptions(): void {
    const asked = this.displayOptions;
    const shown = this.marksHidden ? { ...asked, positionsAndOrders: false } : asked;
    const { overlayState } = this.chart;
    const current = overlayState.positions.displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS;
    if (this.chart.isRemoved() || sameTradingDisplayOptions(current, shown)) {
      return;
    }
    overlayState.positions.displayOptions = shown;
    overlayState.staged.displayOptions = asked;
    this.chart.displayChanged();
  }
}
