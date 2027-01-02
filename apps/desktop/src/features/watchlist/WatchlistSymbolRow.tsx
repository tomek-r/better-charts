import { useId } from 'react';
import type { WatchQuote } from '../../shared/bridge/types';
import type { WatchedMarket } from './watchlistMarket';
import type { WatchlistPriceColumn } from './watchlistSort';
import { changeDirection, changePercentText, changeText, lastText } from './watchQuoteText';
import type { WatchlistRowItemProps } from './useWatchlistRowOrder';

/** The letter a symbol's round badge wears: its first letter. */
function badgeLetter(symbol: string): string {
  return symbol.slice(0, 1).toUpperCase();
}

/** The classes of the market dot: the shared dot and the status class the chart legend also wears. */
function marketDotClassName(status: WatchedMarket['status']): string {
  return `chart-market-dot chart-market-${status}`;
}

/** The text one visible price column shows of the row's quote. */
function priceText(column: WatchlistPriceColumn, quote: WatchQuote | undefined): string {
  if (column === 'last') {
    return lastText(quote);
  }
  return column === 'change' ? changeText(quote) : changePercentText(quote);
}

export interface WatchlistSymbolRowProps {
  readonly symbol: string;
  /** Whether the active chart shows this symbol, which the row marks as current. */
  readonly isCurrent: boolean;
  /** Whether the session is connected: a row opens no chart while it is not. */
  readonly connected: boolean;
  /** The price columns the row shows after its symbol and market dot. */
  readonly columns: readonly WatchlistPriceColumn[];
  readonly quote: WatchQuote | undefined;
  /** The symbol's market status and the label its dot wears. */
  readonly market: WatchedMarket;
  /** The drag gestures and the row keys the row order gives this row. */
  readonly rowProps: WatchlistRowItemProps;
  /** Binds the row's button under its key, so a removal or a move can hand the focus back to it. */
  readonly rowButtonRef: (button: HTMLButtonElement | null) => void;
  readonly onOpenSymbol: (symbol: string) => void;
  readonly onRemove: () => void;
}

/**
 * One symbol row: the button that opens the symbol on the active chart, wearing the round letter of the symbol,
 * the market dot and one cell per visible price column, and the quiet button that removes it. The button is
 * named by the symbol alone and described by its market dot and the price cells.
 */
export function WatchlistSymbolRow({
  symbol,
  isCurrent,
  connected,
  columns,
  quote,
  market,
  rowProps,
  rowButtonRef,
  onOpenSymbol,
  onRemove,
}: WatchlistSymbolRowProps) {
  const id = useId();
  const labelId = `${id}label`;
  const dotId = `${id}dot`;
  const valueId = `${id}value`;
  const direction = changeDirection(quote);
  const describedBy = [dotId, ...columns.map((column) => `${valueId}-${column}`)].join(' ');
  const openSymbol = () => {
    if (connected) {
      onOpenSymbol(symbol);
    }
  };
  return (
    <li className="watchlist-row" {...rowProps}>
      <button
        ref={rowButtonRef}
        type="button"
        className="watchlist-row-symbol"
        aria-current={isCurrent ? 'true' : undefined}
        aria-disabled={connected ? undefined : 'true'}
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        onClick={openSymbol}
      >
        <span className="watchlist-row-identity">
          <span className="watchlist-row-market-badge">
            <span className="watchlist-row-badge" aria-hidden="true">
              {badgeLetter(symbol)}
            </span>
            <span
              id={dotId}
              role="img"
              className={marketDotClassName(market.status)}
              aria-label={market.label}
              title={market.label}
            />
          </span>
          <span id={labelId} className="watchlist-row-label" title={symbol}>
            {symbol}
          </span>
        </span>
        {columns.map((column) => (
          <span
            key={column}
            id={`${valueId}-${column}`}
            className="watchlist-row-price"
            data-direction={column === 'last' ? undefined : direction}
          >
            {priceText(column, quote)}
          </span>
        ))}
      </button>
      <button type="button" className="watchlist-row-remove" aria-label={`Remove ${symbol}`} onClick={onRemove}>
        ×
      </button>
    </li>
  );
}
