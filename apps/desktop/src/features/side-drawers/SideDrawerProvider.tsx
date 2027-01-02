import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { readStoredJson, writeStoredJson } from '../../shared/storedValue';
import {
  SIDE_DRAWERS,
  SIDE_DRAWER_ORDER,
  withPlaceEntry,
  type SideDrawerId,
  type SideDrawerPlace,
} from './sideDrawerCatalog';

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

const OPEN_DRAWERS_KEY = 'better-charts.side-drawer-open.v1';

/** The drawer a stored place holds, or null when it holds none: an unknown id, a drawer of the other place. */
function storedPlaceDrawer(stored: unknown, place: SideDrawerPlace): SideDrawerId | null {
  return SIDE_DRAWER_ORDER.find((drawer) => drawer === stored && SIDE_DRAWERS[drawer].place === place) ?? null;
}

/** The open drawers read from storage, so a restart reopens the panels the user left open. */
function loadOpenDrawers(): OpenDrawers {
  const stored = readStoredJson(OPEN_DRAWERS_KEY);
  if (typeof stored !== 'object' || stored === null) {
    return NO_OPEN_DRAWERS;
  }
  const places = stored as Partial<Record<SideDrawerPlace, unknown>>;
  return {
    trade: storedPlaceDrawer(places.trade, 'trade'),
    companion: storedPlaceDrawer(places.companion, 'companion'),
  };
}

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
  // Every change is stored as it happens, so a restart reopens the drawers this session left open.
  writeStoredJson(OPEN_DRAWERS_KEY, store.getState().openDrawers);
}

/** Reads `select` from the open drawers, re-rendering only when the value it returns changes. */
function useDrawerSelector<T>(select: (openDrawers: OpenDrawers) => T): T {
  const store = useRequiredContext(SideDrawerStoreContext, MISSING_PROVIDER_MESSAGE);
  return useStore(store, (state) => select(state.openDrawers));
}

/**
 * Which drawer stands in each place: the flag the drawers render from and the strip
 * and header dispatch to. It starts from the drawers storage still holds, so a restart
 * reopens them. The store context stays stable as drawers open and close, so action-only
 * consumers stay idle and a consumer renders again only for its own drawer.
 */
export function SideDrawerProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createFieldStore<SideDrawerState>({ openDrawers: loadOpenDrawers() }));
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
