// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useWindowChrome } from '../src/features/chart-tabs/useWindowChrome';

type UnlistenFn = () => void | Promise<void>;
type Listener = () => void;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const mockState = {
  isMaximized: vi.fn<() => Promise<boolean>>(),
  isFullscreen: vi.fn<() => Promise<boolean>>(),
  minimize: vi.fn<() => Promise<void>>(),
  toggleMaximize: vi.fn<() => Promise<void>>(),
  close: vi.fn<() => Promise<void>>(),
  onResized: vi.fn<(handler: Listener) => Promise<UnlistenFn>>(),
  onMoved: vi.fn<(handler: Listener) => Promise<UnlistenFn>>(),
  onFocusChanged: vi.fn<(handler: Listener) => Promise<UnlistenFn>>(),
};

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => mockState,
}));

function ChromeProbe({ enabled = true }: { enabled?: boolean }) {
  const chrome = useWindowChrome(enabled);
  return (
    <div data-testid="probe" data-fullscreen={String(chrome.fullscreen)} data-maximized={String(chrome.maximized)} />
  );
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function triggerResize(fullscreen?: boolean): Promise<void> {
  if (fullscreen !== undefined) {
    mockState.isFullscreen.mockResolvedValue(fullscreen);
  }
  await act(async () => {
    window.dispatchEvent(new Event('resize'));
  });
  await flushMicrotasks();
}

let resizedHandler: Listener | undefined;
let movedHandler: Listener | undefined;
let focusHandler: Listener | undefined;
let unlistenResized: ReturnType<typeof vi.fn<UnlistenFn>>;
let unlistenMoved: ReturnType<typeof vi.fn<UnlistenFn>>;
let unlistenFocus: ReturnType<typeof vi.fn<UnlistenFn>>;

beforeEach(() => {
  resizedHandler = undefined;
  movedHandler = undefined;
  focusHandler = undefined;
  unlistenResized = vi.fn<UnlistenFn>();
  unlistenMoved = vi.fn<UnlistenFn>();
  unlistenFocus = vi.fn<UnlistenFn>();

  mockState.isMaximized.mockReset().mockResolvedValue(false);
  mockState.isFullscreen.mockReset().mockResolvedValue(false);
  mockState.minimize.mockReset().mockResolvedValue(undefined);
  mockState.toggleMaximize.mockReset().mockResolvedValue(undefined);
  mockState.close.mockReset().mockResolvedValue(undefined);
  mockState.onResized.mockReset().mockImplementation(async (handler) => {
    resizedHandler = handler;
    return unlistenResized;
  });
  mockState.onMoved.mockReset().mockImplementation(async (handler) => {
    movedHandler = handler;
    return unlistenMoved;
  });
  mockState.onFocusChanged.mockReset().mockImplementation(async (handler) => {
    focusHandler = handler;
    return unlistenFocus;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('syncs fullscreen exit from Tauri onResized and onMoved without a second DOM resize', async () => {
  render(<ChromeProbe />);
  await flushMicrotasks();

  const probe = screen.getByTestId('probe');
  expect(probe.dataset.fullscreen).toBe('false');

  // Enter fullscreen.
  await triggerResize(true);
  expect(probe.dataset.fullscreen).toBe('true');

  // Simulate macOS exit animation: DOM resize fires while isFullscreen() is still true.
  await triggerResize();
  expect(probe.dataset.fullscreen).toBe('true');

  // windowDidExitFullScreen clears fullscreen and emits tauri://resize (onResized).
  mockState.isFullscreen.mockResolvedValue(false);
  expect(resizedHandler).toBeDefined();
  await act(async () => {
    resizedHandler?.();
  });
  await flushMicrotasks();
  expect(probe.dataset.fullscreen).toBe('false');

  // Repeat for onMoved.
  await triggerResize(true);
  expect(probe.dataset.fullscreen).toBe('true');

  mockState.isFullscreen.mockResolvedValue(false);
  expect(movedHandler).toBeDefined();
  await act(async () => {
    movedHandler?.();
  });
  await flushMicrotasks();
  expect(probe.dataset.fullscreen).toBe('false');
});

test('settles fullscreen state after DOM resize without follow-up events and schedules no idle timers on mount', async () => {
  vi.useFakeTimers();
  render(<ChromeProbe />);
  await flushMicrotasks();

  expect(mockState.isFullscreen).toHaveBeenCalledTimes(1);
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
  await flushMicrotasks();
  expect(mockState.isFullscreen).toHaveBeenCalledTimes(1);

  const probe = screen.getByTestId('probe');
  await triggerResize(true);
  expect(probe.dataset.fullscreen).toBe('true');

  // DOM resize fires while isFullscreen() is still true.
  await triggerResize();
  expect(probe.dataset.fullscreen).toBe('true');

  // Fullscreen clears slightly later with no further event.
  mockState.isFullscreen.mockResolvedValue(false);
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
  await flushMicrotasks();
  expect(probe.dataset.fullscreen).toBe('false');
});

test('ignores stale out-of-order isFullscreen replies', async () => {
  render(<ChromeProbe />);
  await flushMicrotasks();

  const probe = screen.getByTestId('probe');
  const firstReply = createDeferred<boolean>();
  const secondReply = createDeferred<boolean>();
  mockState.isFullscreen
    .mockImplementationOnce(() => firstReply.promise)
    .mockImplementationOnce(() => secondReply.promise);

  await triggerResize();
  await triggerResize();

  await act(async () => {
    secondReply.resolve(false);
  });
  await flushMicrotasks();
  expect(probe.dataset.fullscreen).toBe('false');

  await act(async () => {
    firstReply.resolve(true);
  });
  await flushMicrotasks();
  expect(probe.dataset.fullscreen).toBe('false');
});

test('unsubscribes Tauri listeners on unmount including registrations resolving after unmount', async () => {
  const deferredFocusUnlisten = createDeferred<UnlistenFn>();
  const lateUnlisten = vi.fn<UnlistenFn>();
  mockState.onFocusChanged.mockReturnValueOnce(deferredFocusUnlisten.promise);

  const { unmount } = render(<ChromeProbe />);
  await flushMicrotasks();
  expect(resizedHandler).toBeDefined();
  expect(movedHandler).toBeDefined();
  expect(focusHandler).toBeUndefined();

  unmount();
  expect(unlistenResized).toHaveBeenCalledTimes(1);
  expect(unlistenMoved).toHaveBeenCalledTimes(1);

  await act(async () => {
    deferredFocusUnlisten.resolve(lateUnlisten);
  });
  await flushMicrotasks();
  expect(lateUnlisten).toHaveBeenCalledTimes(1);
});
