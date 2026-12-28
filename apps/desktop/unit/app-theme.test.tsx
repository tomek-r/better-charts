// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  getResolvedTheme,
  getThemePreference,
  initAppTheme,
  isAppThemePreference,
  LIGHT_MEDIA_QUERY,
  readStoredThemePreference,
  resetAppThemeForTests,
  resolveThemePreference,
  setThemePreference,
  subscribeTheme,
  THEME_STORAGE_KEY,
  useAppTheme,
} from '../src/shared/theme/appTheme';
import { darkPalette, lightPalette, palette } from '../src/shared/theme/palette';

interface MatchMediaStub {
  readonly setMatches: (next: boolean) => void;
  readonly listenerCount: () => number;
}

const originalMatchMedia = window.matchMedia;
let themeColorMeta: HTMLMetaElement;

function installMatchMediaStub(initialMatches: boolean): MatchMediaStub {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const stub = (query: string): MediaQueryList => ({
    get matches() {
      return query === LIGHT_MEDIA_QUERY ? matches : false;
    },
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === 'function') {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === 'function') {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    },
    dispatchEvent: () => false,
  });

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: stub,
  });

  return {
    setMatches: (next: boolean) => {
      matches = next;
      const event = { matches: next, media: LIGHT_MEDIA_QUERY } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount: () => listeners.size,
  };
}

beforeEach(() => {
  themeColorMeta = document.createElement('meta');
  themeColorMeta.name = 'theme-color';
  themeColorMeta.content = darkPalette.root;
  document.head.appendChild(themeColorMeta);
});

afterEach(() => {
  cleanup();
  resetAppThemeForTests();
  window.localStorage.clear();
  themeColorMeta.remove();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.cssText = '';
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
  vi.restoreAllMocks();
});

test('defaults to dark theme with dark palette values', () => {
  expect(getThemePreference()).toBe('dark');
  expect(getResolvedTheme()).toBe('dark');
  expect(palette.root).toBe(darkPalette.root);
  expect(document.documentElement.dataset.theme).toBeUndefined();
});

test('setThemePreference("light") updates storage, DOM, palette, and notifies subscribers', () => {
  const listener = vi.fn<() => void>();
  const unsubscribe = subscribeTheme(listener);

  setThemePreference('light');

  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  expect(getThemePreference()).toBe('light');
  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(themeColorMeta.content).toBe(lightPalette.root);
  expect(palette.root).toBe(lightPalette.root);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  setThemePreference('dark');

  expect(listener).toHaveBeenCalledTimes(1);
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(themeColorMeta.content).toBe(darkPalette.root);
  expect(palette.root).toBe(darkPalette.root);
});

test('setThemePreference("system") follows matchMedia and live OS changes only while active', () => {
  const media = installMatchMediaStub(true);
  const listener = vi.fn<() => void>();
  subscribeTheme(listener);

  setThemePreference('system');

  expect(getThemePreference()).toBe('system');
  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(palette.root).toBe(lightPalette.root);
  expect(media.listenerCount()).toBe(1);
  expect(listener).toHaveBeenCalledTimes(1);

  media.setMatches(false);

  expect(getResolvedTheme()).toBe('dark');
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(palette.root).toBe(darkPalette.root);
  expect(themeColorMeta.content).toBe(darkPalette.root);
  expect(listener).toHaveBeenCalledTimes(2);

  setThemePreference('dark');
  expect(media.listenerCount()).toBe(0);

  media.setMatches(true);
  expect(getResolvedTheme()).toBe('dark');
  expect(listener).toHaveBeenCalledTimes(3);
});

test('initAppTheme restores stored preference and falls back to dark on invalid values', () => {
  document.documentElement.style.background = 'rgb(0, 0, 0)';
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light');

  expect(initAppTheme()).toBe('light');
  expect(getThemePreference()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.documentElement.style.background).toBe('');
  expect(palette.root).toBe(lightPalette.root);

  window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');

  expect(initAppTheme()).toBe('dark');
  expect(getThemePreference()).toBe('dark');
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(palette.root).toBe(darkPalette.root);
});

test('useAppTheme updates reactively on preference and system media changes', () => {
  const media = installMatchMediaStub(false);
  const hook = renderHook(() => useAppTheme());

  expect(hook.result.current.preference).toBe('dark');
  expect(hook.result.current.resolved).toBe('dark');

  act(() => {
    hook.result.current.setPreference('light');
  });
  expect(hook.result.current.preference).toBe('light');
  expect(hook.result.current.resolved).toBe('light');

  act(() => {
    hook.result.current.setPreference('system');
  });
  expect(hook.result.current.preference).toBe('system');
  expect(hook.result.current.resolved).toBe('dark');

  act(() => {
    media.setMatches(true);
  });
  expect(hook.result.current.preference).toBe('system');
  expect(hook.result.current.resolved).toBe('light');
});

test('isAppThemePreference accepts only the three stored preference values', () => {
  expect(['dark', 'light', 'system'].map((value) => isAppThemePreference(value))).toEqual([true, true, true]);
  expect([null, undefined, '', 'sepia', 123].map((value) => isAppThemePreference(value))).toEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
});

test('readStoredThemePreference reads each stored value and defaults to dark when storage throws', () => {
  for (const stored of ['dark', 'light', 'system'] as const) {
    window.localStorage.setItem(THEME_STORAGE_KEY, stored);
    expect(readStoredThemePreference()).toBe(stored);
  }

  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('storage blocked');
  });
  expect(readStoredThemePreference()).toBe('dark');
});

test('resolveThemePreference maps system through media queries and defaults to dark without one', () => {
  installMatchMediaStub(true);
  expect(resolveThemePreference('system')).toBe('light');

  installMatchMediaStub(false);
  expect(resolveThemePreference('system')).toBe('dark');
  expect(resolveThemePreference('light')).toBe('light');
  expect(resolveThemePreference('dark')).toBe('dark');

  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });
  expect(resolveThemePreference('system')).toBe('dark');
});

test('keeps a new preference in memory when storage writes throw', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage blocked');
  });

  setThemePreference('light');

  expect(getThemePreference()).toBe('light');
  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('notifies subscribers only when the preference or the resolved theme changes', () => {
  const media = installMatchMediaStub(false);
  const listener = vi.fn<() => void>();
  const unsubscribe = subscribeTheme(listener);

  setThemePreference('dark');
  expect(listener).toHaveBeenCalledTimes(0);

  setThemePreference('system');
  expect(getResolvedTheme()).toBe('dark');
  expect(listener).toHaveBeenCalledTimes(1);

  media.setMatches(false);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
});

test('paints a preference change when the theme-color meta tag is missing', () => {
  themeColorMeta.remove();

  setThemePreference('light');

  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.head.querySelector('meta[name="theme-color"]')).toBeNull();
});
