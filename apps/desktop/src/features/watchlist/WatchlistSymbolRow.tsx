import type { WatchlistRowItemProps } from './useWatchlistRowOrder';

/** The letter a symbol's round badge wears: its first letter. */
function badgeLetter(symbol: string): string {
  return symbol.slice(0, 1).toUpperCase();
}

export interface WatchlistSymbolRowProps {
  readonly symbol: string;
  /** Whether the active chart shows this symbol, which the row marks as current. */
  readonly isCurrent: boolean;
  /** Whether the session is connected: a row opens no chart while it is not. */
  readonly connected: boolean;
  /** The drag gestures and the row keys the row order gives this row. */
  readonly rowProps: WatchlistRowItemProps;
  /** Binds the row's button under its key, so a removal or a move can hand the focus back to it. */
  readonly rowButtonRef: (button: HTMLButtonElement | null) => void;
  readonly onOpenSymbol: (symbol: string) => void;
  readonly onRemove: () => void;
}

/**
 * One symbol row: the button that opens the symbol on the active chart, wearing the round letter of the symbol,
 * and the quiet button that removes it.
 */
export function WatchlistSymbolRow({
  symbol,
  isCurrent,
  connected,
  rowProps,
  rowButtonRef,
  onOpenSymbol,
  onRemove,
}: WatchlistSymbolRowProps) {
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
        onClick={openSymbol}
      >
        <span className="watchlist-row-badge" aria-hidden="true">
          {badgeLetter(symbol)}
        </span>
        <span className="watchlist-row-label">{symbol}</span>
      </button>
      <button type="button" className="watchlist-row-remove" aria-label={`Remove ${symbol}`} onClick={onRemove}>
        ×
      </button>
    </li>
  );
}
