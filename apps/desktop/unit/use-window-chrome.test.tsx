// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useWindowChrome } from '../src/features/chart-tabs/useWindowChrome';
import { mediaQueryAnswer } from './helpers/mediaQueryStub';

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

/** The window the hook asks for, swappable per case so a partial or throwing window can be exercised. */
let currentWindowImpl: () => Partial<typeof mockState> = () => mockState;
let isTauriValue = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => isTauriValue,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => currentWindowImpl(),
}));

const CHROME_ACTIONS = ['minimize', 'toggleMaximize', 'close'] as const;
type ChromeAction = (typeof CHROME_ACTIONS)[number];

function ChromeProbe({ enabled = true }: { enabled?: boolean }) {
  const chrome = useWindowChrome(enabled);
  return (
    <div data-testid="probe" data-fullscreen={String(chrome.fullscreen)} data-maximized={String(chrome.maximized)}>
      {CHROME_ACTIONS.map((action) => (
        <button key={action} type="button" onClick={() => chrome[action]()}>
          {action}
        </button>
      ))}
    </div>
  );
}

function expectNoWindowListeners(): void {
  expect(mockState.onResized).not.toHaveBeenCalled();
  expect(mockState.onMoved).not.toHaveBeenCalled();
  expect(mockState.onFocusChanged).not.toHaveBeenCalled();
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Dispatches one DOM event and lets the hook's promise chain settle. */
async function dispatchDom(target: EventTarget, type: string): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new Event(type));
  });
  await flushMicrotasks();
}

async function triggerResize(fullscreen?: boolean): Promise<void> {
  if (fullscreen !== undefined) {
    mockState.isFullscreen.mockResolvedValue(fullscreen);
  }
  await dispatchDom(window, 'resize');
}

/** Clicks one of the probe's window actions and lets its native reply land. */
async function clickAction(action: ChromeAction): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: action }));
  await flushMicrotasks();
}

/** The window flags the probe renders right now. */
function probeState(): DOMStringMap {
  return screen.getByTestId('probe').dataset;
}

async function advanceTimers(milliseconds: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
  });
  await flushMicrotasks();
}

/** Mounts the probe on fake timers and fires one resize, so the settle timers start counting from zero. */
async function mountAndResize(): Promise<void> {
  vi.useFakeTimers();
  render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();
}

/**
 * Plays the macOS fullscreen exit animation: entering fullscreen, then the DOM resize that fires while
 * `isFullscreen()` still reports true, so the probe must stay fullscreen until the native query flips.
 */
async function resizeDuringFullscreenExitAnimation(): Promise<void> {
  await triggerResize(true);
  expect(probeState().fullscreen).toBe('true');

  await triggerResize();
  expect(probeState().fullscreen).toBe('true');

  mockState.isFullscreen.mockResolvedValue(false);
}

/** A `matchMedia` whose `(display-mode: fullscreen)` query the case fires by hand. */
function stubFullscreenQuery(): EventTarget {
  const target = new EventTarget();
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    ...mediaQueryAnswer(query, false),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  }));
  return target;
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
  isTauriValue = true;
  currentWindowImpl = () => mockState;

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
  vi.restoreAllMocks();
});

test('syncs fullscreen exit from Tauri onResized and onMoved without a second DOM resize', async () => {
  render(<ChromeProbe />);
  await flushMicrotasks();

  const probe = screen.getByTestId('probe');
  expect(probe.dataset.fullscreen).toBe('false');

  await resizeDuringFullscreenExitAnimation();

  // windowDidExitFullScreen emits tauri://resize, which reaches the onResized listener.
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
  await resizeDuringFullscreenExitAnimation();

  // Fullscreen clears slightly later, with no further event to trigger it.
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

test('touches no native window API while disabled, even when window events fire', async () => {
  render(<ChromeProbe enabled={false} />);
  await flushMicrotasks();

  await act(async () => {
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flushMicrotasks();

  expect(mockState.isMaximized).not.toHaveBeenCalled();
  expect(mockState.isFullscreen).not.toHaveBeenCalled();
  expectNoWindowListeners();
});

test('forwards window actions and tracks the state toggleMaximize reports', async () => {
  render(<ChromeProbe />);
  await flushMicrotasks();

  await clickAction('minimize');
  await clickAction('close');
  expect(mockState.minimize).toHaveBeenCalledTimes(1);
  expect(mockState.close).toHaveBeenCalledTimes(1);

  mockState.isMaximized.mockResolvedValue(true);
  await clickAction('toggleMaximize');
  expect(probeState().maximized).toBe('true');

  mockState.isMaximized.mockResolvedValue(false);
  await clickAction('toggleMaximize');
  expect(probeState().maximized).toBe('false');
});

test('rejected window action promises never escape the hook', async () => {
  mockState.minimize.mockRejectedValue(new Error('minimize refused'));
  mockState.toggleMaximize.mockRejectedValue(new Error('toggle refused'));
  mockState.close.mockRejectedValue(new Error('close refused'));
  render(<ChromeProbe />);
  await flushMicrotasks();

  await clickAction('minimize');
  await clickAction('toggleMaximize');
  await clickAction('close');

  expect(probeState().maximized).toBe('false');
  expect(mockState.isMaximized).toHaveBeenCalledTimes(1);
});

test('a stale toggleMaximize reply cannot overwrite a newer one', async () => {
  render(<ChromeProbe />);
  await flushMicrotasks();

  const staleReply = createDeferred<boolean>();
  const freshReply = createDeferred<boolean>();
  mockState.isMaximized
    .mockImplementationOnce(() => staleReply.promise)
    .mockImplementationOnce(() => freshReply.promise);

  await clickAction('toggleMaximize');
  await clickAction('toggleMaximize');
  await act(async () => {
    freshReply.resolve(true);
  });
  await flushMicrotasks();
  await act(async () => {
    staleReply.resolve(false);
  });
  await flushMicrotasks();

  expect(probeState().maximized).toBe('true');
});

test('ignores stale isMaximized replies and one that lands after unmount', async () => {
  vi.useFakeTimers();
  const { unmount } = render(<ChromeProbe />);
  await flushMicrotasks();

  const staleSync = createDeferred<boolean>();
  const freshSync = createDeferred<boolean>();
  mockState.isMaximized.mockImplementationOnce(() => staleSync.promise).mockImplementationOnce(() => freshSync.promise);

  await triggerResize();
  await triggerResize();

  await act(async () => {
    freshSync.resolve(true);
  });
  await flushMicrotasks();
  expect(probeState().maximized).toBe('true');

  await act(async () => {
    staleSync.resolve(false);
  });
  await flushMicrotasks();
  expect(probeState().maximized).toBe('true');

  const lateSync = createDeferred<boolean>();
  mockState.isMaximized.mockReturnValueOnce(lateSync.promise);
  await triggerResize();
  unmount();
  await act(async () => {
    lateSync.resolve(true);
  });
  await flushMicrotasks();

  expect(mockState.isMaximized).toHaveBeenCalledTimes(4);
});

test('resyncs on focus, visibility, native focus, and the fullscreen media query until unmount', async () => {
  vi.useFakeTimers();
  const fullscreenQuery = stubFullscreenQuery();
  const { unmount } = render(<ChromeProbe />);
  await flushMicrotasks();
  expect(mockState.isMaximized).toHaveBeenCalledTimes(1);

  await dispatchDom(window, 'focus');
  await dispatchDom(document, 'visibilitychange');
  await dispatchDom(fullscreenQuery, 'change');
  expect(mockState.isMaximized).toHaveBeenCalledTimes(4);

  expect(focusHandler).toBeDefined();
  await act(async () => {
    focusHandler?.();
  });
  await flushMicrotasks();
  expect(mockState.isMaximized).toHaveBeenCalledTimes(5);

  unmount();
  await dispatchDom(window, 'focus');
  await dispatchDom(fullscreenQuery, 'change');
  expect(mockState.isMaximized).toHaveBeenCalledTimes(5);
});

test('schedules settle syncs at 150ms and 500ms after a resize', async () => {
  await mountAndResize();
  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);

  await advanceTimers(149);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);

  await advanceTimers(1);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(3);

  await advanceTimers(349);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(3);

  await advanceTimers(1);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(4);
});

test('a second resize restarts the settle timers instead of stacking them', async () => {
  await mountAndResize();

  await advanceTimers(100);
  await triggerResize();
  expect(mockState.isMaximized).toHaveBeenCalledTimes(3);

  await advanceTimers(50);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(3);

  await advanceTimers(100);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(4);
});

test('unmounting cancels the settle timers a resize scheduled', async () => {
  vi.useFakeTimers();
  const { unmount } = render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();
  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);

  unmount();
  await advanceTimers(1000);
  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);
});

test('mounts cleanly when the native window exposes no optional listeners', async () => {
  currentWindowImpl = () => ({
    isMaximized: mockState.isMaximized,
    isFullscreen: mockState.isFullscreen,
    minimize: mockState.minimize,
    toggleMaximize: mockState.toggleMaximize,
    close: mockState.close,
  });
  render(<ChromeProbe />);
  await flushMicrotasks();

  expect(mockState.isMaximized).toHaveBeenCalledTimes(1);
  expectNoWindowListeners();
});

test('stays inert when the runtime is not Tauri', async () => {
  isTauriValue = false;
  render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();

  expect(mockState.isMaximized).not.toHaveBeenCalled();
  expect(mockState.onResized).not.toHaveBeenCalled();
});

test('stays inert when the native window cannot be resolved', async () => {
  currentWindowImpl = () => {
    throw new Error('no native window');
  };
  render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();
  await clickAction('minimize');
  await clickAction('toggleMaximize');
  await clickAction('close');

  expect(mockState.isMaximized).not.toHaveBeenCalled();
  expect(mockState.minimize).not.toHaveBeenCalled();
  expect(mockState.toggleMaximize).not.toHaveBeenCalled();
  expect(mockState.close).not.toHaveBeenCalled();
});

test('ignores listener registrations that reject', async () => {
  mockState.onResized.mockRejectedValue(new Error('resize listener refused'));
  mockState.onMoved.mockRejectedValue(new Error('move listener refused'));
  mockState.onFocusChanged.mockRejectedValue(new Error('focus listener refused'));
  render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();

  expect(probeState().maximized).toBe('false');
  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);
});

test('swallows rejected isMaximized, isFullscreen, and unlisten promises', async () => {
  mockState.isMaximized.mockRejectedValue(new Error('maximize query refused'));
  mockState.isFullscreen.mockRejectedValue(new Error('fullscreen query refused'));
  mockState.onResized.mockImplementationOnce(async () => () => Promise.reject(new Error('unlisten refused')));

  const { unmount } = render(<ChromeProbe />);
  await flushMicrotasks();
  await triggerResize();
  unmount();
  await flushMicrotasks();

  expect(mockState.isMaximized).toHaveBeenCalledTimes(2);
  expect(mockState.isFullscreen).toHaveBeenCalledTimes(2);
});
