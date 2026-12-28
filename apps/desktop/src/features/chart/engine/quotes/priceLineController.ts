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

/** The ids the Bid/Ask pair is drawn under, so the setting can take the two away again. */
const ASK_QUOTE_LINE_ID = 'bid-ask:ask';
const BID_QUOTE_LINE_ID = 'bid-ask:bid';

/**
 * Owns the native Lightweight Charts price lines: the Bid/Ask pair, the staged
 * draft and every position and order bracket. The desired set is rebuilt on each
 * sync and then diffed against the live lines, so a line is created once and
 * afterwards only re-priced.
 *
 * The Bid/Ask lines stay native, but their axis tags come from the price-axis
 * tags primitive: the library's label alignment restacks a pair this close on
 * every tick, because it splits its labels around the series' last price and
 * that price alternates between the two sides of the spread.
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

  constructor(
    private readonly candles: ISeriesApi<'Candlestick'>,
    private readonly state: ChartOverlayState,
    private readonly priceTags: PriceAxisTagsPrimitive,
  ) {}

  setBidAsk(ask?: number, bid?: number): void {
    this.state.priceLines.ask = ask;
    this.state.priceLines.bid = bid;
    this.syncQuoteTags();
  }

  /** What the Bid and ask setting asks: which of the line and the tag are drawn, and in which colours. */
  setBidAskAppearance(appearance: ChartBidAskAppearance): void {
    if (sameBidAskAppearance(appearance, this.bidAsk)) {
      return;
    }
    this.bidAsk = appearance;
    this.priceTags.applyOptions({ askColor: appearance.ask, bidColor: appearance.bid });
    this.syncQuoteTags();
    this.sync();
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
    this.syncQuoteTags();
    this.sync();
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
  private syncQuoteTags(): void {
    const { ask, bid } = this.drawnQuote();
    if (drawsBidAskLabels(this.bidAsk.mode)) {
      this.priceTags.update({ ask, bid });
      return;
    }
    this.priceTags.update({ ask: undefined, bid: undefined });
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
    /** A quote line carries no axis tag of its own: the tags primitive paints those. */
    const addQuoteLine = (id: string, price: number | undefined, color: string): void => {
      add(id, price, color, false, true);
    };
    if (drawsBidAskLines(this.bidAsk.mode)) {
      const quote = this.drawnQuote();
      addQuoteLine(ASK_QUOTE_LINE_ID, quote.ask, this.bidAsk.ask);
      addQuoteLine(BID_QUOTE_LINE_ID, quote.bid, this.bidAsk.bid);
    }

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
      this.candles.removePriceLine(line);
      this.nativePriceLines.delete(id);
    }
    for (const [id, { price, color, label, lineVisible }] of desired) {
      const axisLabelTextColor = axisTagTextColor(color);
      const existing = this.nativePriceLines.get(id);
      if (existing) {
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
      } else {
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
    }
  }
}
