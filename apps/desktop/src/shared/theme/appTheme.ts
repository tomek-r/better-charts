import { useSyncExternalStore } from 'react';
import { setActivePalette, themePalette } from './palette';
import type { ThemeMode } from './palette';

export type AppThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = ThemeMode;

export interface AppThemeState {
  readonly preference: AppThemePreference;
  readonly resolved: ResolvedTheme;
  readonly setPreference: (preference: AppThemePreference) => void;
}

export const THEME_STORAGE_KEY = 'better-charts.theme';
export const LIGHT_MEDIA_QUERY = '(prefers-color-scheme: light)';

let currentPreference: AppThemePreference = 'dark';
let currentResolved: ResolvedTheme = 'dark';
const listeners = new Set<() => void>();
let mediaQuery: MediaQueryList | null = null;
let mediaListener: ((event: MediaQueryListEvent) => void) | null = null;

/** Runtime type guard for persisted or external theme preference values. */
export function isAppThemePreference(value: unknown): value is AppThemePreference {
  return value === 'dark' || value === 'light' || value === 'system';
}

/** Reads the saved theme preference from localStorage, defaulting to `'dark'`. */
export function readStoredThemePreference(): AppThemePreference {
  if (typeof window === 'undefined') {
    return 'dark';
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isAppThemePreference(stored) ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

/** Resolves a user preference (`'dark'`, `'light'`, or `'system'`) to a concrete theme mode. */
export function resolveThemePreference(preference: AppThemePreference): ResolvedTheme {
  if (preference !== 'system') {
    return preference;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia(LIGHT_MEDIA_QUERY).matches ? 'light' : 'dark';
  }
  return 'dark';
}

function writeStoredThemePreference(preference: AppThemePreference): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Restricted storage contexts keep the in-memory preference without failing.
  }
}

function applyResolvedTheme(resolved: ResolvedTheme): void {
  setActivePalette(resolved);
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (resolved === 'light') {
    root.dataset.theme = 'light';
  } else {
    delete root.dataset.theme;
  }
  root.style.colorScheme = resolved;
  root.style.background = '';
  const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColorMeta !== null) {
    themeColorMeta.content = themePalette(resolved).root;
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function detachMediaSubscription(): void {
  if (mediaQuery !== null && mediaListener !== null) {
    mediaQuery.removeEventListener('change', mediaListener);
  }
  mediaQuery = null;
  mediaListener = null;
}

function syncMediaSubscription(): void {
  detachMediaSubscription();
  if (currentPreference !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return;
  }
  const query = window.matchMedia(LIGHT_MEDIA_QUERY);
  const listener = (event: MediaQueryListEvent): void => {
    if (currentPreference !== 'system') {
      return;
    }
    const nextResolved: ResolvedTheme = event.matches ? 'light' : 'dark';
    if (nextResolved === currentResolved) {
      return;
    }
    currentResolved = nextResolved;
    applyResolvedTheme(currentResolved);
    notifyListeners();
  };
  query.addEventListener('change', listener);
  mediaQuery = query;
  mediaListener = listener;
}

/** Initializes the runtime theme from stored preference and OS media state. */
export function initAppTheme(): ResolvedTheme {
  currentPreference = readStoredThemePreference();
  currentResolved = resolveThemePreference(currentPreference);
  applyResolvedTheme(currentResolved);
  syncMediaSubscription();
  notifyListeners();
  return currentResolved;
}

/** Returns the active user theme preference. */
export function getThemePreference(): AppThemePreference {
  return currentPreference;
}

/** Returns the active resolved theme mode (`'dark'` or `'light'`). */
export function getResolvedTheme(): ResolvedTheme {
  return currentResolved;
}

/** Persists and applies a new theme preference. */
export function setThemePreference(preference: AppThemePreference): void {
  const prevPreference = currentPreference;
  const prevResolved = currentResolved;
  currentPreference = preference;
  currentResolved = resolveThemePreference(preference);
  writeStoredThemePreference(preference);
  applyResolvedTheme(currentResolved);
  syncMediaSubscription();
  if (prevPreference !== currentPreference || prevResolved !== currentResolved) {
    notifyListeners();
  }
}

/** Subscribes to theme state changes and returns an unsubscribe callback. */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Resets module theme state, DOM attributes, and media listeners for unit tests. */
export function resetAppThemeForTests(): void {
  detachMediaSubscription();
  listeners.clear();
  currentPreference = 'dark';
  currentResolved = 'dark';
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Ignore storage failures during test teardown.
    }
  }
  applyResolvedTheme('dark');
}

/** Subscribes a React component to the current theme preference, resolved mode, and setter. */
export function useAppTheme(): AppThemeState {
  const preference = useSyncExternalStore(subscribeTheme, getThemePreference, getThemePreference);
  const resolved = useSyncExternalStore(subscribeTheme, getResolvedTheme, getResolvedTheme);
  return { preference, resolved, setPreference: setThemePreference };
}
