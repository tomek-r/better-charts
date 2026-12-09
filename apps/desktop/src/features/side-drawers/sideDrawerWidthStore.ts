import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { clampSideDrawerWidth, loadSideDrawerWidth, saveSideDrawerWidth } from './sideDrawerWidth';

/** The one width preference every right-side drawer reads. */
interface SideDrawerWidthState {
  readonly preferredWidth: number;
}

/** The stylesheet variable the drawer's width and the dashboard's padding both follow. */
const CSS_WIDTH_VARIABLE = '--side-drawer-width';

/** Seeded from storage at import, so the first paint already uses the width the user chose. */
const sideDrawerWidthStore = createStore<SideDrawerWidthState>(() => ({
  preferredWidth: loadSideDrawerWidth(),
}));

function windowWidth(): number {
  return window.innerWidth;
}

function subscribeToWindowResize(onWindowResize: () => void): () => void {
  window.addEventListener('resize', onWindowResize);
  return () => window.removeEventListener('resize', onWindowResize);
}

/**
 * The width the drawers are drawn at now: the preferred width clamped to this
 * window, so a shrink narrows the drawer and a later growth gives the preferred
 * width back.
 */
export function useSideDrawerWidth(): number {
  const preferredWidth = useStore(sideDrawerWidthStore, (state) => state.preferredWidth);
  const currentWindowWidth = useSyncExternalStore(subscribeToWindowResize, windowWidth, windowWidth);
  return clampSideDrawerWidth(preferredWidth, currentWindowWidth);
}

/** Records a new preference while a drag runs; the drag stores it once it ends. */
export function setPreferredSideDrawerWidth(width: number): void {
  sideDrawerWidthStore.setState({ preferredWidth: width });
}

/** Stores the preference, which outlives a restart. */
export function storePreferredSideDrawerWidth(): void {
  saveSideDrawerWidth(sideDrawerWidthStore.getState().preferredWidth);
}

/**
 * Writes the width in force into the stylesheet variable, so the drawer and the
 * chart card beside it resize together. Mounted once, by the strip.
 */
export function useAppliedSideDrawerWidth(): void {
  const width = useSideDrawerWidth();
  useEffect(() => {
    document.documentElement.style.setProperty(CSS_WIDTH_VARIABLE, `${width}px`);
  }, [width]);
}
