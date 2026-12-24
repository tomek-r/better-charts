import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { SymbolSearchResult } from '../../../shared/bridge/types';

/** Results one lookup asks for; the broker matches the query, so one page covers the name. */
const LOOKUP_LIMIT = 20;

/**
 * Longest an unanswered lookup may hold a start; past it the symbol counts as not listed.
 * MT5 syncs its symbol list while an account switches, so the answer can take seconds.
 */
const LOOKUP_TIMEOUT_MS = 8000;

/** The lookup each symbol is waiting on or running, so charts on that symbol share its one answer. */
const lookupsInFlight = new Map<string, Promise<boolean>>();

/** The last queued lookup; the next one starts once this settles, so the bridge sees one search at a time. */
let lookupQueue: Promise<void> = Promise.resolve();

/**
 * True when the broker's symbol list holds `symbol`. The bridge and the EA hold one search, and
 * a newer `search_symbols` replaces an older one still waiting for its answer, which would then
 * run into its timeout and count as not listed. The window therefore runs its lookups one after
 * another, and charts asking for the same symbol while its lookup waits or runs share it.
 */
export function brokerListsSymbol(symbol: string): Promise<boolean> {
  const shared = lookupsInFlight.get(symbol);
  if (shared !== undefined) {
    return shared;
  }
  const lookup = lookupQueue.then(() => lookUpSymbol(symbol));
  // Whatever this lookup answers, the lookup behind it still gets its turn.
  lookupQueue = lookup.then(
    () => undefined,
    () => undefined,
  );
  lookupsInFlight.set(symbol, lookup);
  const forget = () => {
    if (lookupsInFlight.get(symbol) !== lookup) {
      return;
    }
    lookupsInFlight.delete(symbol);
  };
  void lookup.then(forget, forget);
  return lookup;
}

/**
 * Asks the bridge for `symbol` on its turn. `search_symbols` answers on the
 * `symbol-search-result` event, so the listener is ready before the request;
 * a failed or unanswered search counts as not listed.
 */
async function lookUpSymbol(symbol: string): Promise<boolean> {
  let settled = false;
  let stopListening: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<boolean>((resolve) => {
      const settle = (listed: boolean) => {
        settled = true;
        resolve(listed);
      };
      timer = setTimeout(() => settle(false), LOOKUP_TIMEOUT_MS);
      void listen<SymbolSearchResult>('symbol-search-result', (event) => {
        if (event.payload.query === symbol) {
          settle(event.payload.symbols.some((entry) => entry.symbol === symbol));
        }
      })
        .then((unlisten) => {
          // A lookup that already timed out has no use for the listener it registered late.
          if (settled) {
            unlisten();
            return;
          }
          stopListening = unlisten;
          return invoke('search_symbols', { query: symbol, limit: LOOKUP_LIMIT });
        })
        .catch(() => settle(false));
    });
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    stopListening?.();
  }
}
