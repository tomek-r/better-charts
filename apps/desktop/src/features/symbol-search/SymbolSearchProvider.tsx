import { createContext, useMemo, useState, type ReactNode } from 'react';
import { createFieldStore, useStoreField, type FieldStore } from '../../shared/store/fieldStore';
import { useRequiredContext } from '../../shared/context/useRequiredContext';

/** A watchlist a search is opened for: the account whose list it is, and how a pick lands in it. */
export interface SymbolReceiver {
  readonly accountKey: string;
  readonly addSymbol: (symbol: string) => void;
}

/** Where a pick goes: to the chart the window shows, to a new tab beside it, or into a watchlist. */
export type SymbolSearchTarget = 'activeChart' | 'newTab' | SymbolReceiver;

interface SymbolSearchState {
  searchOpen: boolean;
  /** Where the open search's pick goes; a search opened while one is open keeps the target it has. */
  target: SymbolSearchTarget;
}

/** How the header and the hotkeys open the search and close it again. */
export interface SymbolSearchControls {
  /** Opens the search over `target`; a search already open keeps the target it has. */
  openSearch(target: SymbolSearchTarget): void;
  closeSearch(): void;
}

const SearchStoreContext = createContext<FieldStore<SymbolSearchState> | null>(null);

export function SymbolSearchProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createFieldStore<SymbolSearchState>({ searchOpen: false, target: 'activeChart' }));
  return <SearchStoreContext value={store}>{children}</SearchStoreContext>;
}

/** Header controls stay stable while dialog visibility, its target and query state change. */
export function useSymbolSearchControls(): SymbolSearchControls {
  const store = useRequiredContext(
    SearchStoreContext,
    'useSymbolSearchControls must be used inside SymbolSearchProvider.',
  );
  return useMemo(
    () => ({
      openSearch: (target: SymbolSearchTarget) => {
        if (store.getState().searchOpen) {
          return;
        }
        store.setters.setTarget(target);
        store.setters.setSearchOpen(true);
      },
      closeSearch: () => store.setters.setSearchOpen(false),
    }),
    [store],
  );
}

/** Open state for views that need to share visibility without owning search data. */
export function useSymbolSearchOpen(): boolean {
  const store = useRequiredContext(SearchStoreContext, 'useSymbolSearchOpen must be used inside SymbolSearchProvider.');
  const [searchOpen] = useStoreField(store, 'searchOpen');
  return searchOpen;
}

/** Where the open search's pick goes, which the view reads to send its pick to the chart, a tab or a list. */
export function useSymbolSearchTarget(): SymbolSearchTarget {
  const store = useRequiredContext(
    SearchStoreContext,
    'useSymbolSearchTarget must be used inside SymbolSearchProvider.',
  );
  const [target] = useStoreField(store, 'target');
  return target;
}
