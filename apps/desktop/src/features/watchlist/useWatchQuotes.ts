import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type { WatchQuote, WatchQuotesEvent } from '../../shared/bridge/types';

/** What a watchlist's live feed shows: its quotes, the symbols the broker lacks and its last error. */
export interface WatchQuotes {
  readonly quotes: ReadonlyMap<string, WatchQuote>;
  readonly unavailable: ReadonlySet<string>;
  readonly error: string | undefined;
}

const SYMBOL_SEPARATOR = '\u0000';

/** The feed of no symbols: nothing connected, nothing listed. */
const NO_QUOTES: WatchQuotes = { quotes: new Map(), unavailable: new Set(), error: undefined };

/** The sorted symbols keyed so content alone decides whether the feed restarts, or '' when nothing feeds. */
function feedKeyOf(symbols: readonly string[], connected: boolean): string {
  if (!connected || symbols.length === 0) {
    return '';
  }
  return [...symbols].sort().join(SYMBOL_SEPARATOR);
}

/** The plain text of a refusal: the bridge rejects with a string, a listener may reject with an Error. */
function refusalText(reason: unknown): string {
  if (typeof reason === 'string') {
    return reason;
  }
  return reason instanceof Error ? reason.message : String(reason);
}

/** The state with one event folded in: quotes replace by symbol, an unavailable symbol loses its quote. */
function withEvent(state: WatchQuotes, event: WatchQuotesEvent): WatchQuotes {
  const quotes = new Map(state.quotes);
  const unavailable = new Set(state.unavailable);
  for (const quote of event.quotes) {
    quotes.set(quote.symbol, quote);
    unavailable.delete(quote.symbol);
  }
  for (const symbol of event.unavailable) {
    quotes.delete(symbol);
    unavailable.add(symbol);
  }
  return { ...state, quotes, unavailable };
}

/** The quotes a changed list keeps: only those of the symbols it still holds. */
function listedQuotes(
  quotes: ReadonlyMap<string, WatchQuote>,
  listed: ReadonlySet<string>,
): ReadonlyMap<string, WatchQuote> {
  return new Map([...quotes].filter(([symbol]) => listed.has(symbol)));
}

/** The unavailable symbols a changed list keeps: only those it still holds. */
function listedUnavailable(unavailable: ReadonlySet<string>, listed: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...unavailable].filter((symbol) => listed.has(symbol)));
}

/** The state of the feed `key` stands for: nothing for the empty key, its own listed symbols otherwise. */
function stateForKey(key: string, current: WatchQuotes): WatchQuotes {
  if (key === '') {
    return NO_QUOTES;
  }
  const listed = new Set(key.split(SYMBOL_SEPARATOR));
  return {
    quotes: listedQuotes(current.quotes, listed),
    unavailable: listedUnavailable(current.unavailable, listed),
    error: undefined,
  };
}

/**
 * The live quotes of the connected feed, one per listed symbol. Only the set of symbols and the connection
 * start or stop the feed; a changed list keeps the quotes of the symbols it still holds and a disconnect
 * forgets every quote, so no old price ever shows as live.
 */
export function useWatchQuotes(symbols: readonly string[], connected: boolean): WatchQuotes {
  const [state, setState] = useState<WatchQuotes>(NO_QUOTES);
  const [stateKey, setStateKey] = useState('');
  const feedKey = feedKeyOf(symbols, connected);
  const adoptsKey = stateKey !== feedKey;
  const shown = adoptsKey ? stateForKey(feedKey, state) : state;
  if (adoptsKey) {
    // Adopting the feed key while rendering leaves no frame on the quotes of the feed it replaces.
    setStateKey(feedKey);
    setState(shown);
  }

  useEffect(() => {
    if (feedKey === '') {
      return;
    }
    const requested = feedKey.split(SYMBOL_SEPARATOR);
    const subscriptions = new SubscriptionScope();
    let disposed = false;
    const fail = (reason: unknown): void => {
      if (!disposed) {
        setState((current) => ({ ...current, error: refusalText(reason) }));
      }
    };
    void listen<WatchQuotesEvent>('watch-quotes', (event) => {
      if (!disposed) {
        setState((current) => withEvent(current, event.payload));
      }
    })
      .then((stopListening) => {
        subscriptions.add(stopListening);
        if (disposed) {
          return undefined;
        }
        return invoke('watch_quotes', { symbols: requested }).catch(fail);
      })
      .catch(fail);
    return () => {
      disposed = true;
      subscriptions.dispose();
      void invoke('watch_quotes', { symbols: [] }).catch(() => undefined);
    };
  }, [feedKey]);

  return shown;
}
