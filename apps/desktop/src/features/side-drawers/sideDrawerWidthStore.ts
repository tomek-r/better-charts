import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { useSideDrawerPlaceOpen } from './SideDrawerProvider';
import { otherSideDrawerPlace, withPlaceEntry, type SideDrawerPlace } from './sideDrawerCatalog';
import {
  clampSideDrawerWidth,
  loadSideDrawerWidth,
  saveSideDrawerWidth,
  SIDE_DRAWER_MIN_WIDTH_PX,
  type SideDrawerSpace,
} from './sideDrawerWidth';

/** Each place's width preference, kept apart so one panel's width never stands in for the other's. */
interface SideDrawerWidthState {
  readonly preferredWidths: Readonly<Record<SideDrawerPlace, number>>;
}

/** The stylesheet variable each place's panel width is published under. */
const CSS_WIDTH_VARIABLES: Readonly<Record<SideDrawerPlace, string>> = {
  trade: '--side-drawer-width',
  companion: '--side-drawer-width-companion',
};

/** Seeded from storage at import, so the first paint already uses the widths the user chose. */
const sideDrawerWidthStore = createStore<SideDrawerWidthState>(() => ({
  preferredWidths: {
    trade: loadSideDrawerWidth('trade'),
    companion: loadSideDrawerWidth('companion'),
  },
}));

function windowWidth(): number {
  return window.innerWidth;
}

function subscribeToWindowResize(onWindowResize: () => void): () => void {
  window.addEventListener('resize', onWindowResize);
  return () => window.removeEventListener('resize', onWindowResize);
}

function useWindowWidth(): number {
  return useSyncExternalStore(subscribeToWindowResize, windowWidth, windowWidth);
}

function usePreferredWidth(place: SideDrawerPlace): number {
  return useStore(sideDrawerWidthStore, (state) => state.preferredWidths[place]);
}

/**
 * Width `place`'s panel reserves for the panel of the other place: the trade place comes first and
 * leaves the companion its minimum width, while the companion place leaves the trade panel the
 * width it is really drawn at. Neither preference is touched, so the narrowed panel returns to its
 * own width once the room comes back.
 */
function reservedWidth(place: SideDrawerPlace, otherPreferredWidth: number, windowWidth: number): number {
  if (place === 'trade') {
    return SIDE_DRAWER_MIN_WIDTH_PX;
  }
  const tradeSpace: SideDrawerSpace = {
    place: 'trade',
    windowWidth,
    otherPlaceWidth: SIDE_DRAWER_MIN_WIDTH_PX,
  };
  return clampSideDrawerWidth(otherPreferredWidth, tradeSpace);
}

/**
 * The room `place`'s panel is clamped against now: the window, and the other place's panel while that
 * place is open.
 */
export function useSideDrawerSpace(place: SideDrawerPlace): SideDrawerSpace {
  const otherPlace = otherSideDrawerPlace(place);
  const otherPlaceOpen = useSideDrawerPlaceOpen(otherPlace);
  const otherPreferredWidth = usePreferredWidth(otherPlace);
  const currentWindowWidth = useWindowWidth();
  if (!otherPlaceOpen) {
    return { place, windowWidth: currentWindowWidth, otherPlaceWidth: null };
  }
  return {
    place,
    windowWidth: currentWindowWidth,
    otherPlaceWidth: reservedWidth(place, otherPreferredWidth, currentWindowWidth),
  };
}

/**
 * The width `place`'s panel is drawn at now: its preferred width clamped to this window and to the
 * panel of the other place, so a shrink narrows the panel and a later growth gives the preference back.
 */
export function useSideDrawerWidth(place: SideDrawerPlace): number {
  const preferredWidth = usePreferredWidth(place);
  const space = useSideDrawerSpace(place);
  return clampSideDrawerWidth(preferredWidth, space);
}

/** Records a new preference while a drag runs; the drag stores it once it ends. */
export function setPreferredSideDrawerWidth(place: SideDrawerPlace, width: number): void {
  sideDrawerWidthStore.setState((state) => ({
    preferredWidths: withPlaceEntry(state.preferredWidths, place, width),
  }));
}

/** Stores `place`'s preference, which outlives a restart. */
export function storePreferredSideDrawerWidth(place: SideDrawerPlace): void {
  saveSideDrawerWidth(place, sideDrawerWidthStore.getState().preferredWidths[place]);
}

/**
 * Writes the width in force for `place` into its stylesheet variable, so that place's panel and the
 * chart beside it resize together. Mounted once per place, by the strip.
 */
export function useAppliedSideDrawerWidth(place: SideDrawerPlace): void {
  const width = useSideDrawerWidth(place);
  useEffect(() => {
    document.documentElement.style.setProperty(CSS_WIDTH_VARIABLES[place], `${width}px`);
  }, [place, width]);
}
