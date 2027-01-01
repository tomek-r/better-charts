import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { SIDE_DRAWERS, withPlaceEntry, type SideDrawerId, type SideDrawerPlace } from './sideDrawerCatalog';

export type { SideDrawerId };

/** The drawer standing in each place, or null while that place shows none. */
type OpenDrawers = Readonly<Record<SideDrawerPlace, SideDrawerId | null>>;

interface SideDrawerState {
  openDrawers: OpenDrawers;
}

type SideDrawerStore = FieldStore<SideDrawerState>;

interface SideDrawerActions {
  toggleDrawer: (drawer: SideDrawerId) => void;
  /** Opens `drawer` in its own place, leaving the other place as it is. */
  openDrawer: (drawer: SideDrawerId) => void;
}

const SideDrawerStoreContext = createContext<SideDrawerStore | null>(null);

const MISSING_PROVIDER_MESSAGE = 'Side drawer hooks must be used within SideDrawerProvider.';

const NO_OPEN_DRAWERS: OpenDrawers = { trade: null, companion: null };

/** Toggling the drawer already standing in a place closes it; another drawer takes its place. */
function toggledDrawer(openDrawer: SideDrawerId | null, drawer: SideDrawerId): SideDrawerId | null {
  return openDrawer === drawer ? null : drawer;
}

/** Replaces the drawer standing in `drawer`'s place, leaving every other place as it is. */
function replacePlaceDrawer(
  store: SideDrawerStore,
  drawer: SideDrawerId,
  nextDrawer: (openDrawer: SideDrawerId | null) => SideDrawerId | null,
): void {
  const { place } = SIDE_DRAWERS[drawer];
  store.setters.setOpenDrawers((drawers) => withPlaceEntry(drawers, place, nextDrawer(drawers[place])));
}

/** Reads `select` from the open drawers, re-rendering only when the value it returns changes. */
function useDrawerSelector<T>(select: (openDrawers: OpenDrawers) => T): T {
  const store = useRequiredContext(SideDrawerStoreContext, MISSING_PROVIDER_MESSAGE);
  return useStore(store, (state) => select(state.openDrawers));
}

/**
 * Which drawer stands in each place: the flag the drawers render from and the strip
 * and header dispatch to. The store context stays stable as drawers open and close,
 * so action-only consumers stay idle and a consumer renders again only for its own drawer.
 */
export function SideDrawerProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createFieldStore<SideDrawerState>({ openDrawers: NO_OPEN_DRAWERS }));
  return <SideDrawerStoreContext value={store}>{children}</SideDrawerStoreContext>;
}

export function useSideDrawerOpen(drawer: SideDrawerId): boolean {
  const { place } = SIDE_DRAWERS[drawer];
  return useDrawerSelector((openDrawers) => openDrawers[place] === drawer);
}

/** True while a drawer of `place` is open, whichever drawer that is. */
export function useSideDrawerPlaceOpen(place: SideDrawerPlace): boolean {
  return useDrawerSelector((openDrawers) => openDrawers[place] !== null);
}

export function useSideDrawerActions(): SideDrawerActions {
  const store = useRequiredContext(SideDrawerStoreContext, MISSING_PROVIDER_MESSAGE);
  return useMemo(
    () => ({
      toggleDrawer: (drawer: SideDrawerId) =>
        replacePlaceDrawer(store, drawer, (openDrawer) => toggledDrawer(openDrawer, drawer)),
      openDrawer: (drawer: SideDrawerId) => replacePlaceDrawer(store, drawer, () => drawer),
    }),
    [store],
  );
}
