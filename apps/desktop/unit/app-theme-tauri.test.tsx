// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  getResolvedTheme,
  initAppTheme,
  LIGHT_MEDIA_QUERY,
  resetAppThemeForTests,
  setThemePreference,
  subscribeTheme,
} from '../src/shared/theme/appTheme';
import { darkPalette, lightPalette } from '../src/shared/theme/palette';
import { mediaQueryAnswer } from './helpers/mediaQueryStub';

type NativeTheme = 'light' | 'dark';
type ThemeChangeListener = (event: { payload: NativeTheme }) => void;
type UnlistenFn = () => void;

const mockWindow = {
  setTheme: vi.fn<(theme?: NativeTheme | null) => Promise<void>>(),
  theme: vi.fn<() => Promise<NativeTheme | null>>(),
  setBackgroundColor: vi.fn<(color: string) => Promise<void>>(),
  onThemeChanged: vi.fn<(handler: ThemeChangeListener) => Promise<UnlistenFn>>(),
};

/** The native window the app asks for; a case swaps it for a window without `theme` or a throwing one. */
let currentWindowImpl: () => Partial<typeof mockWindow> = () => mockWindow;

/** A promise the test settles by hand, so a native reply can land after the app moved on. */
function pendingReply<T>(): { promise: Promise<T>; settle: (value: T) => void } {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => currentWindowImpl(),
}));

/** The OS colour scheme the WebView reports. */
function stubOsColorScheme(light: boolean): void {
  const answer = (query: string): MediaQueryList => mediaQueryAnswer(query, light && query === LIGHT_MEDIA_QUERY);
  vi.spyOn(window, 'matchMedia').mockImplementation(answer);
}

/** Lets the chained `setTheme` -> `theme()` -> apply promises run to completion. */
async function settleNativeTheme(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  currentWindowImpl = () => mockWindow;
  mockWindow.setTheme.mockReset().mockResolvedValue(undefined);
  mockWindow.theme.mockReset().mockResolvedValue('dark');
  mockWindow.setBackgroundColor.mockReset().mockResolvedValue(undefined);
  mockWindow.onThemeChanged.mockReset().mockResolvedValue(() => undefined);
});

afterEach(() => {
  resetAppThemeForTests();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.cssText = '';
  vi.restoreAllMocks();
});

test('switching from dark to system adopts the light theme the native window reports', async () => {
  stubOsColorScheme(false);
  mockWindow.theme.mockResolvedValue('light');

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();

  expect(mockWindow.setTheme).toHaveBeenCalledWith(null);
  expect(mockWindow.theme).toHaveBeenCalledTimes(1);
  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(mockWindow.setBackgroundColor).toHaveBeenLastCalledWith(lightPalette.root);
});

test('switching from light to system adopts the dark theme the native window reports', async () => {
  stubOsColorScheme(true);
  mockWindow.theme.mockResolvedValue('dark');

  initAppTheme();
  setThemePreference('light');
  setThemePreference('system');
  await settleNativeTheme();

  expect(mockWindow.setTheme).toHaveBeenCalledWith(null);
  expect(getResolvedTheme()).toBe('dark');
});

test('system mode follows native theme changes and unlistens once the preference leaves system', async () => {
  stubOsColorScheme(false);
  let emitNativeTheme: ThemeChangeListener | undefined;
  const unlisten = vi.fn<UnlistenFn>();
  const lateUnlisten = vi.fn<UnlistenFn>();
  const lateRegistration = pendingReply<UnlistenFn>();
  mockWindow.onThemeChanged.mockImplementationOnce(async (handler) => {
    emitNativeTheme = handler;
    return unlisten;
  });
  mockWindow.onThemeChanged.mockImplementationOnce(() => lateRegistration.promise);

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();

  const listener = vi.fn<() => void>();
  const unsubscribe = subscribeTheme(listener);

  emitNativeTheme?.({ payload: 'light' });
  expect(getResolvedTheme()).toBe('light');
  emitNativeTheme?.({ payload: 'dark' });
  expect(getResolvedTheme()).toBe('dark');
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();

  setThemePreference('dark');
  expect(unlisten).toHaveBeenCalledTimes(1);

  // A registration still pending when the user leaves System unlistens as soon as it resolves.
  setThemePreference('system');
  setThemePreference('dark');
  lateRegistration.settle(lateUnlisten);
  await settleNativeTheme();
  expect(lateUnlisten).toHaveBeenCalledTimes(1);
});

test('a stale native theme reply is ignored after the user chose a fixed theme', async () => {
  stubOsColorScheme(false);
  const staleReply = pendingReply<NativeTheme | null>();
  mockWindow.theme.mockReturnValue(staleReply.promise);

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();
  setThemePreference('dark');
  await settleNativeTheme();

  staleReply.settle('light');
  await settleNativeTheme();

  expect(getResolvedTheme()).toBe('dark');
  expect(document.documentElement.dataset.theme).toBeUndefined();
});

test('hands the native window the concrete theme and its root colour for fixed preferences', async () => {
  stubOsColorScheme(false);
  initAppTheme();

  setThemePreference('light');
  await settleNativeTheme();
  expect(mockWindow.setTheme).toHaveBeenLastCalledWith('light');
  expect(mockWindow.setBackgroundColor).toHaveBeenLastCalledWith(lightPalette.root);

  setThemePreference('dark');
  await settleNativeTheme();
  expect(mockWindow.setTheme).toHaveBeenLastCalledWith('dark');
  expect(mockWindow.setBackgroundColor).toHaveBeenLastCalledWith(darkPalette.root);
});

test('falls back to the WebView colour scheme when the native window reports no usable theme', async () => {
  stubOsColorScheme(true);
  mockWindow.theme.mockResolvedValue(null);
  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();
  expect(getResolvedTheme()).toBe('light');

  // The native window is free to answer with a theme the app does not know.
  mockWindow.theme.mockResolvedValue('sepia' as unknown as NativeTheme);
  setThemePreference('dark');
  setThemePreference('system');
  await settleNativeTheme();
  expect(getResolvedTheme()).toBe('light');
});

test('adopts the WebView colour scheme when the native window exposes no theme query', async () => {
  stubOsColorScheme(true);
  currentWindowImpl = () => ({ ...mockWindow, theme: undefined });

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();

  expect(document.documentElement.dataset.theme).toBe('light');
  expect(getResolvedTheme()).toBe('light');
});

test('a stale native theme reply cannot land on a later system selection', async () => {
  stubOsColorScheme(false);
  const staleReply = pendingReply<NativeTheme | null>();
  mockWindow.theme.mockReturnValueOnce(staleReply.promise);

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();

  setThemePreference('light');
  setThemePreference('system');
  await settleNativeTheme();

  staleReply.settle('light');
  await settleNativeTheme();

  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(getResolvedTheme()).toBe('dark');
});

test('a native theme change that arrives after leaving system is ignored', async () => {
  stubOsColorScheme(false);
  let emitNativeTheme: ThemeChangeListener | undefined;
  mockWindow.onThemeChanged.mockImplementationOnce(async (handler) => {
    emitNativeTheme = handler;
    return () => undefined;
  });

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();
  setThemePreference('light');
  await settleNativeTheme();

  emitNativeTheme?.({ payload: 'dark' });
  await settleNativeTheme();

  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('keeps the app theme working when the native window cannot be reached', async () => {
  stubOsColorScheme(true);
  currentWindowImpl = () => {
    throw new Error('the native window is unavailable');
  };

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();

  expect(getResolvedTheme()).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(mockWindow.setTheme).not.toHaveBeenCalled();
});

test('ignores native window promises that reject, including a rejected unlisten', async () => {
  stubOsColorScheme(true);
  mockWindow.setTheme.mockRejectedValue(new Error('setTheme refused'));
  mockWindow.setBackgroundColor.mockRejectedValue(new Error('background refused'));
  mockWindow.onThemeChanged.mockResolvedValue(() => Promise.reject(new Error('unlisten refused')));

  initAppTheme();
  setThemePreference('system');
  await settleNativeTheme();
  setThemePreference('dark');
  await settleNativeTheme();

  expect(mockWindow.setTheme).toHaveBeenLastCalledWith('dark');
  expect(getResolvedTheme()).toBe('dark');
});
