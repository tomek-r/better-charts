import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { StarIcon } from '../../shared/ui/icons/StarIcon';
import { ErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { afterExitAnimation } from '../../shared/ui/animation/afterExitAnimation';
import { useDraggablePanel } from '../../shared/ui/dialog/useDraggablePanel';
import type { BrokerSymbol } from '../../shared/bridge/types';

function SymbolResultRow({
  item,
  isFavorite,
  chooseSymbol,
  toggleFavorite,
}: {
  item: BrokerSymbol;
  isFavorite: boolean;
  chooseSymbol: (item: BrokerSymbol) => Promise<void>;
  toggleFavorite: (item: BrokerSymbol) => void;
}) {
  const action = `${isFavorite ? 'Remove' : 'Add'} ${item.symbol} ${isFavorite ? 'from' : 'to'} favorites`;

  return (
    <div className="search-result-row">
      <button onClick={() => void chooseSymbol(item)}>
        <strong>{item.symbol}</strong>
        <span>{item.description}</span>
      </button>
      <button
        className="favorite-toggle"
        aria-label={action}
        aria-pressed={isFavorite}
        onClick={() => toggleFavorite(item)}
      >
        <StarIcon filled={isFavorite} />
      </button>
    </div>
  );
}

/** One labelled list of ready-made symbols; the label shows even while the list is empty. */
function SymbolSection({
  label,
  items,
  isFavorite,
  keyPrefix,
  chooseSymbol,
  toggleFavorite,
}: {
  label: string;
  items: BrokerSymbol[];
  isFavorite: (item: BrokerSymbol) => boolean;
  keyPrefix: string;
  chooseSymbol: (item: BrokerSymbol) => Promise<void>;
  toggleFavorite: (item: BrokerSymbol) => void;
}) {
  return (
    <>
      <div className="search-section-label">{label}</div>
      {items.map((symbol) => (
        <SymbolResultRow
          item={symbol}
          isFavorite={isFavorite(symbol)}
          chooseSymbol={chooseSymbol}
          toggleFavorite={toggleFavorite}
          key={`${keyPrefix}${symbol.symbol}`}
        />
      ))}
    </>
  );
}

export function SymbolSearchDialog({
  closing,
  onClose,
  onExited,
  searchQuery,
  setSearchQuery,
  searchResults,
  searchLoading,
  searchError,
  searchSource,
  favorites,
  recent,
  chooseSymbol,
  toggleFavorite,
}: {
  closing: boolean;
  onClose: () => void;
  /** The backdrop's exit animation ended: the view can unmount the dialog now. */
  onExited: () => void;
  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  searchResults: BrokerSymbol[];
  searchLoading: boolean;
  searchError: string | undefined;
  searchSource: 'live' | 'cached' | undefined;
  favorites: BrokerSymbol[];
  recent: BrokerSymbol[];
  chooseSymbol: (item: BrokerSymbol) => Promise<void>;
  toggleFavorite: (item: BrokerSymbol) => void;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { panelStyle, onHandlePointerDown } = useDraggablePanel(panel);
  // The fade is the backdrop's own animation, so its `animationend` decides when to unmount.
  useEffect(() => {
    if (!closing) {
      return;
    }
    return afterExitAnimation(backdrop.current, onExited);
  }, [closing, onExited]);
  const favoriteSymbols = new Set(favorites.map((item) => item.symbol));
  const recentOnly = recent.filter((item) => !favoriteSymbols.has(item.symbol));
  const firstResult = searchQuery.trim() ? searchResults[0] : (favorites[0] ?? recentOnly[0]);

  return (
    <div
      ref={backdrop}
      className={`search-backdrop${closing ? ' is-closing' : ''}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={panel}
        className="search-panel"
        style={panelStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-title"
      >
        <div className="search-title" onPointerDown={onHandlePointerDown}>
          <h2 id="search-title">Search symbols</h2>
          <button onClick={onClose} aria-label="Close search">
            ×
          </button>
        </div>
        <input
          autoComplete="one-time-code"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && firstResult) {
              void chooseSymbol(firstResult);
            }
          }}
          placeholder="Search symbol — e.g. NAS100"
        />
        {searchLoading && searchResults.length === 0 && (
          <div className="search-skeleton" role="status" aria-label="Searching MT5 symbols">
            <span />
            <span />
            <span />
          </div>
        )}
        {searchError && <ErrorNotification message={searchError} />}
        {!searchLoading && searchQuery && !searchError && searchResults.length === 0 && (
          <p className="search-hint">No symbols found.</p>
        )}
        {searchSource === 'cached' && (
          <p className="search-hint">Cached results — bridge offline. List saved from MT5.</p>
        )}
        <div className="search-results">
          {!searchQuery.trim() ? (
            <>
              <SymbolSection
                label="Favorites"
                items={favorites}
                isFavorite={() => true}
                keyPrefix="favorite-"
                chooseSymbol={chooseSymbol}
                toggleFavorite={toggleFavorite}
              />
              <SymbolSection
                label="Recent"
                items={recentOnly}
                isFavorite={() => false}
                keyPrefix="recent-"
                chooseSymbol={chooseSymbol}
                toggleFavorite={toggleFavorite}
              />
            </>
          ) : (
            searchResults.map((item) => (
              <SymbolResultRow
                item={item}
                isFavorite={favoriteSymbols.has(item.symbol)}
                chooseSymbol={chooseSymbol}
                toggleFavorite={toggleFavorite}
                key={item.symbol}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}
