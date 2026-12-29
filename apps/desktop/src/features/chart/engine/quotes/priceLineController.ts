import { LineStyle, type IPriceLine, type ISeriesApi } from 'lightweight-charts';
import type { ChartOverlayState } from '../surface/buildChartPlugins';
import { orderOverlayId } from '../trading/overlayIds';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from '../trading/tradingDisplayOptions';
import { TRADING_COLORS } from '../trading/tradingOverlayDrawing';
import { orderExitPrices } from '../trading/positionDragPreview';
import { axisTagTextColor } from '../text/priceTag';
import {
  defaultChartScalesAppearance,
  drawsBidAskLabels,
  drawsBidAskLines,
  sameBidAskAppearance,
  type BidAskDrawingState,
  type ChartBidAskAppearance,
} from '../surface/chartScalesAppearance';
import { quoteOnDrawnClose, type QuotePrices } from './drawnQuote';
import type { PriceAxisTagsPrimitive } from './priceAxisTagsPrimitive';
import { isPositiveFinite } from '../../../../shared/finiteNumber';

/** What the overlay canvas needs to paint the Bid/Ask pair, read from the controller's state. */
export interface QuoteLinesSnapshot {
  visible: boolean;
  ask?: number;
  bid?: number;
  askColor: string;
  bidColor: string;
}

/**
 * Owns the chart's price lines: the staged draft and every position and order bracket are native
 * Lightweight Charts price lines, while the Bid/Ask pair is painted on the quote overlay canvas so a
 * 30 Hz quote never invalidates the chart. The desired set of native lines is rebuilt on each sync
 * and then diffed against the live ones, so a line is created once and afterwards only re-priced.
 *
 * The Bid/Ask pair brings its axis tags from the price-axis tags primitive, which draws them on the
 * overlay axis canvas: the library's label alignment restacks a pair this close on every tick,
 * because it splits its labels around the series' last price and that price alternates between the
 * two sides of the spread.
 *
 * What is drawn of the pair, and in which colours, is the Bid and ask setting's. While the price axis shows
 * a Heikin Ashi close instead of the real prices, the pair marks that close and keeps the real spread (see
 * `setDrawnClose`); the trading overlays keep the palette colours the trading rows give them.
 */
export class PriceLineController {
  private readonly nativePriceLines = new Map<string, IPriceLine>();
  private bidAsk: ChartBidAskAppearance = defaultChartScalesAppearance().bidAsk;
  /** The newest Heikin Ashi close while the price axis shows it, which the pair is drawn on; else undefined. */
  private drawnClose: number | undefined;
  /** Repaints the overlay canvases the pair is drawn on; unset until the chart connects it. */
  private onQuoteOverlay?: () => void;

  constructor(
    private readonly candles: ISeriesApi<'Candlestick'>,
    private readonly state: ChartOverlayState,
    private readonly priceTags: PriceAxisTagsPrimitive,
  ) {}

  /** Routes the pair's repaints onto the overlay canvases that draw its lines and axis tags. */
  setOnQuoteOverlay(callback: (() => void) | undefined): void {
    this.onQuoteOverlay = callback;
  }

  /** Mirrors a new quote in; answers whether it moved, so the caller skips the work an unchanged quote needs. */
  setBidAsk(ask?: number, bid?: number): boolean {
    if (this.state.priceLines.ask === ask && this.state.priceLines.bid === bid) {
      return false;
    }
    this.state.priceLines.ask = ask;
    this.state.priceLines.bid = bid;
    this.syncQuoteTags(this.onQuoteOverlay !== undefined);
    this.onQuoteOverlay?.();
    return true;
  }

  /** What the Bid and ask setting asks: which of the line and the tag are drawn, and in which colours. */
  setBidAskAppearance(appearance: ChartBidAskAppearance): void {
    if (sameBidAskAppearance(appearance, this.bidAsk)) {
      return;
    }
    this.bidAsk = appearance;
    this.priceTags.applyOptions({ askColor: appearance.ask, bidColor: appearance.bid });
    this.syncQuoteTags(this.onQuoteOverlay !== undefined);
    this.sync();
    this.onQuoteOverlay?.();
  }

  /**
   * Draws the pair on the close the price axis now shows, or back on the real prices: a Heikin Ashi chart whose
   * real prices stay off the scale hands its newest Heikin Ashi close, and every other chart hands nothing.
   */
  setDrawnClose(close: number | undefined): void {
    if (close === this.drawnClose) {
      return;
    }
    this.drawnClose = close;
    this.syncQuoteTags(this.onQuoteOverlay !== undefined);
    this.sync();
    this.onQuoteOverlay?.();
  }

  /** The pair as the overlay canvas draws it: whether the lines show, where, and in which colours. */
  quoteLines(): QuoteLinesSnapshot {
    const quote = this.drawnQuote();
    return {
      visible: drawsBidAskLines(this.bidAsk.mode),
      ask: quote.ask,
      bid: quote.bid,
      askColor: this.bidAsk.ask,
      bidColor: this.bidAsk.bid,
    };
  }

  /** The quote as the axis draws it: the real Bid and Ask, or the prices the drawn close puts them at. */
  drawnQuote(): QuotePrices {
    return quoteOnDrawnClose(this.state.priceLines, this.drawnClose);
  }

  /** The real Bid and Ask and where the axis draws them, which the dev test hook reads back. */
  quotePrices(): { real: QuotePrices; drawn: QuotePrices } {
    const { ask, bid } = this.state.priceLines;
    return { real: { ask, bid }, drawn: this.drawnQuote() };
  }

  /** What is drawn of the quote right now, which the dev test hook reads back. */
  bidAskState(): BidAskDrawingState {
    const { bid, ask, mode } = this.bidAsk;
    return { linesVisible: drawsBidAskLines(mode), labelsVisible: drawsBidAskLabels(mode), bid, ask };
  }

  /** The tags mark the quote only while they are drawn; hidden, they leave the axis alone. */
  private syncQuoteTags(overlay: boolean): void {
    const { ask, bid } = this.drawnQuote();
    const state = drawsBidAskLabels(this.bidAsk.mode) ? { ask, bid } : { ask: undefined, bid: undefined };
    if (overlay) {
      this.priceTags.updateForOverlay(state);
      return;
    }
    this.priceTags.update(state);
  }

  sync(): void {
    const { staged, positions } = this.state;
    const trading = positions.displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS;
    const desired = new Map<string, { price: number; color: string; label: boolean; lineVisible: boolean }>();
    const add = (id: string, price: number | undefined | null, color: string, label = true, lineVisible = true) => {
      if (isPositiveFinite(price)) {
        desired.set(id, { price, color, label, lineVisible });
      }
    };

    const draft = staged.order;
    if (draft) {
      const draftColor = draft.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell;
      if (Number.isFinite(draft.entry)) {
        add('staged:entry', draft.entry, draftColor, true, trading.extendedPriceLines);
      }
      add('staged:sl', draft.stopLoss, TRADING_COLORS.sl, true, trading.extendedPriceLines);
      add('staged:tp', draft.takeProfit, TRADING_COLORS.tp, true, trading.extendedPriceLines);
    }
    const drag = positions.drag;
    if (trading.positionsAndOrders) {
      for (const position of positions.positions) {
        add(
          `position:${position.id}:entry`,
          position.entry,
          position.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell,
          true,
          trading.extendedPriceLines,
        );
        add(
          `position:${position.id}:sl`,
          drag?.kind === 'sl' && drag.id === position.id ? drag.price : position.stopLoss,
          TRADING_COLORS.sl,
          true,
          trading.extendedPriceLines,
        );
        add(
          `position:${position.id}:tp`,
          drag?.kind === 'tp' && drag.id === position.id ? drag.price : position.takeProfit,
          TRADING_COLORS.tp,
          true,
          trading.extendedPriceLines,
        );
      }
      for (const order of positions.orders) {
        const orderId = orderOverlayId(order.id);
        add(
          `${orderId}:entry`,
          drag?.kind === 'order' && drag.id === order.id ? drag.price : order.price,
          order.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell,
          true,
          trading.extendedPriceLines,
        );
        const { stopLoss, takeProfit } = orderExitPrices(drag, order);
        add(`${orderId}:sl`, stopLoss, TRADING_COLORS.sl, true, trading.extendedPriceLines);
        add(`${orderId}:tp`, takeProfit, TRADING_COLORS.tp, true, trading.extendedPriceLines);
      }
    }

    for (const [id, line] of this.nativePriceLines) {
      if (desired.has(id)) {
        continue;
      }
      this.removeNativeLine(id, line);
    }
    for (const [id, { price, color, label, lineVisible }] of desired) {
      this.upsertNativeLine(id, price, color, label, lineVisible);
    }
  }

  /** Creates or re-prices one native line, leaving one that already shows this price, colour and label alone. */
  private upsertNativeLine(id: string, price: number, color: string, label: boolean, lineVisible: boolean): void {
    const axisLabelTextColor = axisTagTextColor(color);
    const existing = this.nativePriceLines.get(id);
    if (existing !== undefined) {
      const options = existing.options();
      if (
        options.price !== price ||
        options.color !== color ||
        options.axisLabelColor !== color ||
        options.axisLabelTextColor !== axisLabelTextColor ||
        options.axisLabelVisible !== label ||
        options.lineVisible !== lineVisible
      ) {
        existing.applyOptions({
          price,
          color,
          axisLabelColor: color,
          axisLabelTextColor,
          axisLabelVisible: label,
          lineVisible,
        });
      }
      return;
    }
    this.nativePriceLines.set(
      id,
      this.candles.createPriceLine({
        id,
        price,
        color,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lineVisible,
        axisLabelVisible: label,
        axisLabelColor: color,
        axisLabelTextColor,
        title: '',
      }),
    );
  }

  private removeNativeLine(id: string, line: IPriceLine): void {
    this.candles.removePriceLine(line);
    this.nativePriceLines.delete(id);
  }
}
