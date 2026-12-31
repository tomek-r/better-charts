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
  lastPriceDrawing,
  sameBidAskAppearance,
  type BidAskDrawingMode,
  type BidAskDrawingState,
  type ChartBidAskAppearance,
  type ChartLastPriceAppearance,
  type LastPriceDrawingState,
} from '../surface/chartScalesAppearance';
import { quoteMovedOntoClose, type QuotePrices, type QuoteSide } from './drawnQuote';
import type { PriceAxisTagsPrimitive, PriceAxisTagsState } from './priceAxisTagsPrimitive';
import { isPositiveFinite } from '../../../../shared/finiteNumber';
import { samePlainValue } from '../../../../shared/samePlainValue';

/** What the overlay canvas needs to paint the quote, read from the controller's state. */
export interface QuoteLinesSnapshot {
  /** Whether the Bid and Ask pair's lines are drawn. */
  visible: boolean;
  ask?: number;
  bid?: number;
  /** The last traded price, present only while its line is drawn, whatever `visible` says of the pair. */
  last?: number;
  askColor: string;
  bidColor: string;
  lastColor: string;
}

/**
 * Owns the chart's price lines: the staged draft and every position and order bracket are native
 * Lightweight Charts price lines, while the Bid/Ask pair and the last traded price are painted on the
 * quote overlay canvas so a 30 Hz quote never invalidates the chart. The desired set of native lines is
 * rebuilt on each sync and then diffed against the live ones, so a line is created once and afterwards only
 * re-priced.
 *
 * The Bid/Ask pair brings its axis tags from the price-axis tags primitive, which draws them on the
 * overlay axis canvas: the library's label alignment restacks a pair this close on every tick,
 * because it splits its labels around the series' last price and that price alternates between the
 * two sides of the spread. The last traded price has its own line and tag beside them.
 *
 * What is drawn of the pair, and in which colours, is the Bid and ask setting's, and what is drawn of the
 * last traded price, its line and its tag each on their own, is the Last Price setting's. While the price
 * axis shows a Heikin Ashi close instead of the real prices, the pair marks that close and keeps the real
 * spread (see `setDrawnClose`); the trading overlays keep the palette colours the trading rows give them.
 */
export class PriceLineController {
  private readonly nativePriceLines = new Map<string, IPriceLine>();
  private bidAsk: ChartBidAskAppearance = defaultChartScalesAppearance().bidAsk;
  /** What the Last Price setting draws of the last traded price, and in which colour. */
  private lastPrice: ChartLastPriceAppearance = defaultChartScalesAppearance().lastPrice;
  /** The newest Heikin Ashi close while the price axis shows it, which the pair is drawn on; else undefined. */
  private drawnClose: number | undefined;
  /** Whether the candles on screen are built from the last traded price, so its tag keeps its own price. */
  private candlesFollowLast = false;
  /** Repaints the overlay canvases the quote is drawn on; unset until the chart connects it. */
  private onQuoteOverlay?: () => void;

  constructor(
    private readonly candles: ISeriesApi<'Candlestick'>,
    private readonly state: ChartOverlayState,
    private readonly priceTags: PriceAxisTagsPrimitive,
  ) {}

  /** Routes the quote's repaints onto the overlay canvases that draw its lines and axis tags. */
  setOnQuoteOverlay(callback: (() => void) | undefined): void {
    this.onQuoteOverlay = callback;
  }

  /** Mirrors a new quote in; answers whether it moved, so the caller skips the work an unchanged quote needs. */
  setBidAsk(ask?: number, bid?: number, last?: number): boolean {
    const prices = this.state.priceLines;
    if (prices.ask === ask && prices.bid === bid && prices.last === last) {
      return false;
    }
    prices.ask = ask;
    prices.bid = bid;
    prices.last = last;
    this.syncQuoteTags();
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
    this.redrawQuote();
  }

  /** What the Last Price setting asks: what is drawn of the last traded price, and in which colour. */
  setLastPriceAppearance(appearance: ChartLastPriceAppearance): void {
    if (samePlainValue(appearance, this.lastPrice)) {
      return;
    }
    this.lastPrice = appearance;
    this.priceTags.applyOptions({ lastColor: appearance.color });
    this.redrawQuote();
  }

  /** Mirrors in whether the candles on screen are built from the last traded price. */
  setCandlesFollowLast(follows: boolean): void {
    if (follows === this.candlesFollowLast) {
      return;
    }
    this.candlesFollowLast = follows;
    this.redrawQuote();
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
    this.redrawQuote();
  }

  /** The quote as the overlay canvas draws it: whether the pair's lines show, where, and in which colours. */
  quoteLines(): QuoteLinesSnapshot {
    const quote = this.drawnQuote();
    return {
      visible: drawsBidAskLines(this.bidAsk.mode),
      ask: quote.ask,
      bid: quote.bid,
      last: this.drawsLastLine() ? quote.last : undefined,
      askColor: this.bidAsk.ask,
      bidColor: this.bidAsk.bid,
      lastColor: this.lastPrice.color,
    };
  }

  /**
   * The quote as the axis draws it: the real Bid, Ask and last traded price, or the prices the drawn close puts
   * them at. The last traded price comes back only while its line or its tag is drawn.
   */
  drawnQuote(): QuotePrices {
    const moved = quoteMovedOntoClose(this.state.priceLines, this.drawnClose, this.closeSide());
    return this.drawsLast() ? moved : { ask: moved.ask, bid: moved.bid };
  }

  /**
   * The prices the countdown is placed from: the drawn quote while the Bid and Ask labels are drawn, the last
   * traded price alone while they are hidden and its own label is drawn, and the Bid and the Ask alone when
   * nothing labels the axis: hiding the labels never hides the countdown.
   */
  countdownQuote(): QuotePrices {
    const quote = this.drawnQuote();
    if (!this.drawsLastLabel()) {
      return { ask: quote.ask, bid: quote.bid };
    }
    return drawsBidAskLabels(this.bidAsk.mode) ? quote : { last: quote.last };
  }

  /** The real Bid, Ask and last price and where the axis draws them, which the dev test hook reads back. */
  quotePrices(): { real: QuotePrices; drawn: QuotePrices } {
    const { ask, bid, last } = this.state.priceLines;
    return { real: { ask, bid, last }, drawn: this.drawnQuote() };
  }

  /** What is drawn of the quote right now, which the dev test hook reads back. */
  bidAskState(): BidAskDrawingState {
    const { bid, ask, mode } = this.bidAsk;
    return { linesVisible: drawsBidAskLines(mode), labelsVisible: drawsBidAskLabels(mode), bid, ask };
  }

  /** What is drawn of the last traded price right now, which the dev test hook reads back. */
  lastPriceState(): LastPriceDrawingState {
    return { lineVisible: this.drawsLastLine(), labelVisible: this.drawsLastLabel(), color: this.lastPrice.color };
  }

  /** Which tag keeps its own price: the last price's while the candles end on it and its tag is drawn. */
  anchorSide(): QuoteSide {
    return this.candlesFollowLast && this.drawsLastLabel() ? 'last' : 'bid';
  }

  /** Repaints what the quote is drawn on: the axis tags, the native lines and the overlay canvases. */
  private redrawQuote(): void {
    this.syncQuoteTags();
    this.sync();
    this.onQuoteOverlay?.();
  }

  /** The drawing the Last Price setting asks of the last traded price, as the candles on screen now end. */
  private lastDrawing(): BidAskDrawingMode {
    return lastPriceDrawing(this.lastPrice.mode, this.candlesFollowLast);
  }

  /** Whether the last traded price's line is drawn: its setting draws it and the broker sent the price. */
  private drawsLastLine(): boolean {
    return drawsBidAskLines(this.lastDrawing()) && this.hasLastPrice();
  }

  /** Whether the last traded price's tag is drawn: its setting draws it and the broker sent the price. */
  private drawsLastLabel(): boolean {
    return drawsBidAskLabels(this.lastDrawing()) && this.hasLastPrice();
  }

  /** Whether the last traded price is drawn at all: its line, its tag, or both of them. */
  private drawsLast(): boolean {
    return this.drawsLastLine() || this.drawsLastLabel();
  }

  /** Whether the broker has sent a last traded price the chart can draw. */
  private hasLastPrice(): boolean {
    return isPositiveFinite(this.state.priceLines.last);
  }

  /** The price the drawn close lands on: the last traded price while the candles end on it, else the Bid. */
  private closeSide(): QuoteSide {
    return this.candlesFollowLast && this.hasLastPrice() ? 'last' : 'bid';
  }

  /** Hands the tags the quote they mark, through the overlay path while the overlay canvases repaint them. */
  private syncQuoteTags(): void {
    const state = this.quoteTagState();
    if (this.onQuoteOverlay !== undefined) {
      this.priceTags.updateForOverlay(state);
      return;
    }
    this.priceTags.update(state);
  }

  /**
   * The tags' prices: the pair's while the Bid and ask setting draws their tags, the last traded price's own
   * while its tag is drawn, and no prices at all while nothing labels the axis, so it is left alone.
   */
  private quoteTagState(): PriceAxisTagsState {
    const pairLabelsDrawn = drawsBidAskLabels(this.bidAsk.mode);
    const lastLabelDrawn = this.drawsLastLabel();
    if (!pairLabelsDrawn && !lastLabelDrawn) {
      return {};
    }
    const { ask, bid, last } = this.drawnQuote();
    return {
      ask,
      bid,
      last: lastLabelDrawn ? last : undefined,
      anchorSide: this.anchorSide(),
      pairHidden: !pairLabelsDrawn,
    };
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
