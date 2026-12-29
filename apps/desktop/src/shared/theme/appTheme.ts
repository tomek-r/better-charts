import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow, type Window } from '@tauri-apps/api/window';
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
/** Bumped by every native sync, so a `theme()` reply of an older sync is dropped. */
let nativeSyncSeq = 0;
/** Bumped by every native listener teardown, so a late registration unlistens at once. */
let nativeListenerSeq = 0;
let nativeThemeUnlisten: (() => void) | null = null;

/** Runtime type guard for persisted or external theme preference values. */
export function isAppThemePreference(value: unknown): value is AppThemePreference {
  return value === 'dark' || value === 'light' || value === 'system';
}

/** Runtime type guard for a theme the OS or the native window reports. */
function isResolvedTheme(value: unknown): value is ResolvedTheme {
  return value === 'dark' || value === 'light';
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

/** The native window under Tauri, or null in a browser or a stubbed environment without one. */
function tauriWindow(): Window | null {
  if (!isTauri()) {
    return null;
  }
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

/** Paints a resolved theme: runtime palette, page chrome, and the native window background in Tauri. */
function applyThemePresentation(resolved: ResolvedTheme): void {
  setActivePalette(resolved);
  const appWindow = tauriWindow();
  if (appWindow !== null) {
    void appWindow.setBackgroundColor(themePalette(resolved).root).catch(() => undefined);
  }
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

/**
 * Tells the native window which theme to follow. `null` releases the override to the OS, whose real
 * appearance Tauri then reports: the WebView's `prefers-color-scheme` can lag behind a macOS switch.
 */
function syncNativeWindowTheme(preference: AppThemePreference): void {
  nativeSyncSeq += 1;
  const appWindow = tauriWindow();
  if (appWindow === null) {
    return;
  }
  if (preference !== 'system') {
    void appWindow.setTheme(preference).catch(() => undefined);
    return;
  }
  const seq = nativeSyncSeq;
  void appWindow
    .setTheme(null)
    .then(() => (typeof appWindow.theme === 'function' ? appWindow.theme() : null))
    .then((nativeTheme) => {
      if (seq !== nativeSyncSeq || currentPreference !== 'system') {
        return;
      }
      applySystemResolved(isResolvedTheme(nativeTheme) ? nativeTheme : resolveThemePreference('system'));
    })
    .catch(() => undefined);
}

/** Resolves a system theme the OS reported, painting it and telling subscribers when it changed. */
function applySystemResolved(nextResolved: ResolvedTheme): void {
  if (nextResolved === currentResolved) {
    return;
  }
  currentResolved = nextResolved;
  applyThemePresentation(currentResolved);
  notifyListeners();
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function detachNativeThemeSubscription(): void {
  nativeListenerSeq += 1;
  const unlisten = nativeThemeUnlisten;
  nativeThemeUnlisten = null;
  if (unlisten !== null) {
    unlisten();
  }
}

/** Follows the theme Tauri emits for the native window while the preference is `'system'`. */
function syncNativeThemeSubscription(): void {
  if (currentPreference !== 'system') {
    return;
  }
  const appWindow = tauriWindow();
  if (appWindow === null || typeof appWindow.onThemeChanged !== 'function') {
    return;
  }
  const listenerSeq = nativeListenerSeq;
  void appWindow
    .onThemeChanged(({ payload }) => {
      if (currentPreference === 'system') {
        applySystemResolved(payload);
      }
    })
    .then((unlisten) => {
      if (listenerSeq !== nativeListenerSeq) {
        void Promise.resolve(unlisten()).catch(() => undefined);
        return;
      }
      nativeThemeUnlisten = () => {
        void Promise.resolve(unlisten()).catch(() => undefined);
      };
    })
    .catch(() => undefined);
}

function detachMediaSubscription(): void {
  if (mediaQuery !== null && mediaListener !== null) {
    mediaQuery.removeEventListener('change', mediaListener);
  }
  mediaQuery = null;
  mediaListener = null;
  detachNativeThemeSubscription();
}

/** Follows the WebView's `prefers-color-scheme` while the preference is `'system'`. */
function syncSystemMediaSubscription(): void {
  if (currentPreference !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return;
  }
  const query = window.matchMedia(LIGHT_MEDIA_QUERY);
  const listener = (event: MediaQueryListEvent): void => {
    if (currentPreference === 'system') {
      applySystemResolved(event.matches ? 'light' : 'dark');
    }
  };
  query.addEventListener('change', listener);
  mediaQuery = query;
  mediaListener = listener;
}

function syncMediaSubscription(): void {
  detachMediaSubscription();
  syncSystemMediaSubscription();
  syncNativeThemeSubscription();
}

/** Initializes the runtime theme from stored preference and OS media state. */
export function initAppTheme(): ResolvedTheme {
  currentPreference = readStoredThemePreference();
  currentResolved = resolveThemePreference(currentPreference);
  applyThemePresentation(currentResolved);
  syncNativeWindowTheme(currentPreference);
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
  applyThemePresentation(currentResolved);
  syncNativeWindowTheme(currentPreference);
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

/** Resets module theme state, DOM attributes, media listeners, and the native window theme for unit tests. */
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
  applyThemePresentation(currentResolved);
  syncNativeWindowTheme(currentPreference);
}

/** Subscribes a React component to the current theme preference, resolved mode, and setter. */
export function useAppTheme(): AppThemeState {
  const preference = useSyncExternalStore(subscribeTheme, getThemePreference, getThemePreference);
  const resolved = useSyncExternalStore(subscribeTheme, getResolvedTheme, getResolvedTheme);
  return { preference, resolved, setPreference: setThemePreference };
}
