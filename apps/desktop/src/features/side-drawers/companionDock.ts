import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { readStoredJson, writeStoredJson } from '../../shared/storedValue';
import type { SideDrawerPlace } from './sideDrawerCatalog';

/** Where the companion panel docks: left of the chart, left of the trade panel, or right of it. */
export type CompanionDock = 'chartLeft' | 'tradeLeft' | 'tradeRight';

/** Every dock in screen order, left to right. */
export const COMPANION_DOCKS: readonly CompanionDock[] = ['chartLeft', 'tradeLeft', 'tradeRight'];

/** The dock the layout has always kept the companion at, which any unreadable stored dock reads as. */
export const DEFAULT_COMPANION_DOCK: CompanionDock = 'tradeLeft';

const COMPANION_DOCK_KEY = 'better-charts.side-drawer-companion-dock.v1';

interface CompanionDockState {
  readonly dock: CompanionDock;
}

/** A stored dock is returned as it stands; anything else, a first run included, reads as the default. */
export function loadCompanionDock(storage?: Pick<Storage, 'getItem'>): CompanionDock {
  const stored = readStoredJson(COMPANION_DOCK_KEY, storage);
  return COMPANION_DOCKS.find((dock) => dock === stored) ?? DEFAULT_COMPANION_DOCK;
}

/** Seeded from storage at import, so the first paint already docks the companion where the user left it. */
const companionDockStore = createStore<CompanionDockState>(() => ({ dock: loadCompanionDock() }));

/** The dock the companion stands at now, for callbacks that run outside a render. */
export function currentCompanionDock(): CompanionDock {
  return companionDockStore.getState().dock;
}

/** The dock the companion stands at, re-rendering only when it moves. */
export function useCompanionDock(): CompanionDock {
  return useStore(companionDockStore, (state) => state.dock);
}

/** The dock `place`'s panel carries: the trade place never docks, so it reads as none and never re-renders. */
export function useSideDrawerDock(place: SideDrawerPlace): CompanionDock | undefined {
  return useStore(companionDockStore, (state) => (place === 'companion' ? state.dock : undefined));
}

/** Docks the companion at `dock` and stores it, so the position outlives a restart. */
export function setCompanionDock(dock: CompanionDock): void {
  companionDockStore.setState({ dock });
  writeStoredJson(COMPANION_DOCK_KEY, dock);
}
