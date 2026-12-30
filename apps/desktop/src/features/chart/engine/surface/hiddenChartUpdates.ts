import type { Candle } from '../../../../shared/bridge/types';
import type { QuotePrices } from '../quotes/drawnQuote';
import type { PriceLineController } from '../quotes/priceLineController';
import type { ChartLiveBars } from './chartLiveBars';
import type { ChartScalesPresenter } from './chartScalesPresenter';

/** One live quote's prices, and whether the broker clock moved since the chart last drew a quote. */
export interface LiveQuote extends QuotePrices {
  readonly clockMoved: boolean;
}

/** What draws a live update onto the chart. */
export interface LiveUpdateDraws {
  candle(candle: Candle): void;
  quote(quote: LiveQuote): void;
}

/**
 * A hidden chart costs as much to draw as a visible one, so its ticks stop
 * drawing. While hidden it holds at most one forming candle and one quote:
 * a held bar draws once when the next bar opens, and the held candle and
 * quote draw in one step when the tab returns or its bars are read.
 * The broker clock does not wait for that draw: it stamps a quote when the
 * quote arrives, so a held quote only carries whether the clock moved.
 * Invariant: never more than one candle and one quote are held.
 */
export class HiddenChartUpdates {
  private readonly draws: LiveUpdateDraws;
  private visible = true;
  private heldCandle: Candle | undefined;
  private heldQuote: LiveQuote | undefined;

  constructor(draws: LiveUpdateDraws) {
    this.draws = draws;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      return;
    }
    this.catchUpBars();
    this.catchUpQuote();
  }

  candle(candle: Candle): void {
    if (this.visible) {
      this.draws.candle(candle);
      return;
    }
    const held = this.heldCandle;
    if (held && candle.timeMs < held.timeMs) {
      return;
    }
    this.heldCandle = candle;
    if (held && candle.timeMs > held.timeMs) {
      this.draws.candle(held);
    }
  }

  quote(quote: LiveQuote): void {
    if (this.visible) {
      this.draws.quote(quote);
      return;
    }
    this.heldQuote = this.holdQuote(quote);
  }

  /** Draws the held candle, if any, and holds none. */
  catchUpBars(): void {
    const held = this.heldCandle;
    this.heldCandle = undefined;
    if (held) {
      this.draws.candle(held);
    }
  }

  discardCandle(): void {
    this.heldCandle = undefined;
  }

  private catchUpQuote(): void {
    const held = this.heldQuote;
    this.heldQuote = undefined;
    if (held) {
      this.draws.quote(held);
    }
  }

  /** A clock that moved while the chart was hidden stays moved, whichever quote is held last. */
  private holdQuote(quote: LiveQuote): LiveQuote {
    if (!this.heldQuote?.clockMoved) {
      return quote;
    }
    return { ...quote, clockMoved: true };
  }
}

/** A chart's hidden updates, drawn through its live bars, price lines and countdown. */
export function createHiddenChartUpdates(
  liveBars: ChartLiveBars,
  priceLines: PriceLineController,
  scales: ChartScalesPresenter,
): HiddenChartUpdates {
  return new HiddenChartUpdates({
    candle: (candle) => liveBars.update(candle),
    quote: ({ ask, bid, last, clockMoved }) => {
      const priceChanged = priceLines.setBidAsk(ask, bid, last);
      if (priceChanged || clockMoved) {
        scales.syncCountdown();
      }
    },
  });
}
