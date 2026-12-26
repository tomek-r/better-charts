// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createIdlePrefetch } from '../src/features/bridge/market/idlePrefetch';

/** How long the prefetch waits once the first frame has armed the fallback timer. */
const FALLBACK_DELAY_MS = 200;
/** The options the prefetch hands the page's idle callback. */
const IDLE_REQUEST = { timeout: 2000 };
/** The frame handle the simulated page hands out first. */
const FIRST_FRAME_HANDLE = 10;
/** The idle handle the simulated page hands out first. */
const FIRST_IDLE_HANDLE = 20;

/** Which idle-callback functions the simulated page offers the prefetch. */
type IdleApi = 'none' | 'requestOnly' | 'both';

interface QueuedFrame {
  readonly handle: number;
  readonly run: FrameRequestCallback;
}

interface QueuedIdle {
  readonly handle: number;
  readonly run: IdleRequestCallback;
  readonly options: IdleRequestOptions | undefined;
}

/** The page the prefetch runs on: frames and idle callbacks answer only when the test asks them to. */
interface SimulatedPage {
  /** Runs the queued animation frame, the way a painted page does. */
  paint(): void;
  /** Runs the queued idle callback, the way an idle page does. */
  runIdle(): void;
  /** The options of the idle callback the page holds, undefined when it holds none. */
  idleOptions(): IdleRequestOptions | undefined;
  /** The frame handles the prefetch asked the page to cancel, in call order. */
  readonly cancelledFrames: number[];
  /** The idle handles the prefetch asked the page to cancel, in call order. */
  readonly cancelledIdle: number[];
}

/** Installs the page's frame and idle functions, so every queued callback waits for the test. */
function simulatePage(idleApi: IdleApi): SimulatedPage {
  let nextFrame = FIRST_FRAME_HANDLE;
  let nextIdle = FIRST_IDLE_HANDLE;
  let queuedFrame: QueuedFrame | undefined;
  let queuedIdle: QueuedIdle | undefined;
  const cancelledFrames: number[] = [];
  const cancelledIdle: number[] = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback): number => {
    const handle = nextFrame;
    nextFrame += 1;
    queuedFrame = { handle, run };
    return handle;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
    cancelledFrames.push(handle);
    if (queuedFrame?.handle === handle) {
      queuedFrame = undefined;
    }
  });
  vi.stubGlobal(
    'requestIdleCallback',
    idleApi === 'none'
      ? undefined
      : (run: IdleRequestCallback, options?: IdleRequestOptions): number => {
          const handle = nextIdle;
          nextIdle += 1;
          queuedIdle = { handle, run, options };
          return handle;
        },
  );
  vi.stubGlobal(
    'cancelIdleCallback',
    idleApi === 'both'
      ? (handle: number): void => {
          cancelledIdle.push(handle);
          if (queuedIdle?.handle === handle) {
            queuedIdle = undefined;
          }
        }
      : undefined,
  );
  return {
    paint() {
      const frame = queuedFrame;
      queuedFrame = undefined;
      frame?.run(0);
    },
    runIdle() {
      const idle = queuedIdle;
      queuedIdle = undefined;
      idle?.run({ didTimeout: false, timeRemaining: () => 0 });
    },
    idleOptions: () => queuedIdle?.options,
    cancelledFrames,
    cancelledIdle,
  };
}

/** A prefetch on the simulated page, with its snapshot claim and its prefetch itself as spies. */
function setupPrefetch(idleApi: IdleApi) {
  const page = simulatePage(idleApi);
  const prefetch = vi.fn<() => void>();
  const isStillWanted = vi.fn<(dataKey: string) => boolean>(() => true);
  const { schedule, cancel } = createIdlePrefetch({ isStillWanted, prefetch });
  return { page, prefetch, isStillWanted, schedule, cancel };
}

type PrefetchRig = ReturnType<typeof setupPrefetch>;

/** A prefetch with one snapshot scheduled and its first frame painted, so the fallback timer is armed. */
function armFallbackTimer(): PrefetchRig {
  const rig = setupPrefetch('none');
  rig.schedule('snapshot-1');
  rig.page.paint();
  expect(vi.getTimerCount()).toBe(1);
  return rig;
}

/** Lets the fallback delay pass and checks the cancelled snapshot was neither checked for its claim nor prefetched. */
function expectNoPrefetchAfterFallbackDelay(rig: PrefetchRig): void {
  vi.advanceTimersByTime(FALLBACK_DELAY_MS);
  expect(rig.isStillWanted).not.toHaveBeenCalled();
  expect(rig.prefetch).not.toHaveBeenCalled();
}

/** Paints the page, lets the fallback delay pass, and checks the snapshot was claimed and prefetched exactly once. */
function paintAndExpectPrefetch(rig: PrefetchRig, snapshotKey: string): void {
  rig.page.paint();
  vi.advanceTimersByTime(FALLBACK_DELAY_MS);
  expect(rig.isStillWanted.mock.calls).toEqual([[snapshotKey]]);
  expect(rig.prefetch).toHaveBeenCalledTimes(1);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('the fallback prefetch waits for the first frame and then the full 200 ms', () => {
  const rig = setupPrefetch('none');

  rig.schedule('snapshot-1');
  vi.advanceTimersByTime(FALLBACK_DELAY_MS * 10);
  expect(vi.getTimerCount()).toBe(0);
  expect(rig.prefetch).not.toHaveBeenCalled();

  rig.page.paint();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(FALLBACK_DELAY_MS - 1);
  expect(rig.isStillWanted).not.toHaveBeenCalled();
  expect(rig.prefetch).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(rig.isStillWanted.mock.calls).toEqual([['snapshot-1']]);
  expect(rig.prefetch).toHaveBeenCalledTimes(1);
});

test('cancelling after the first frame clears the armed fallback timer so it never fires', () => {
  const rig = armFallbackTimer();

  rig.cancel();

  expect(vi.getTimerCount()).toBe(0);
  expect(rig.page.cancelledFrames).toEqual([]);
  expectNoPrefetchAfterFallbackDelay(rig);
});

test('the cancel hands the armed fallback timer to the page for clearing, once', () => {
  const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
  const rig = setupPrefetch('none');
  rig.schedule('snapshot-1');
  rig.page.paint();
  expect(clearTimeoutSpy).not.toHaveBeenCalled();

  rig.cancel();

  expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
});

test('a newer snapshot clears the fallback timer the previous snapshot armed', () => {
  const rig = armFallbackTimer();

  rig.schedule('snapshot-2');
  expect(vi.getTimerCount()).toBe(0);

  paintAndExpectPrefetch(rig, 'snapshot-2');
});

test('cancelling before the first frame cancels the frame and arms no timer', () => {
  const rig = setupPrefetch('none');
  rig.schedule('snapshot-1');

  rig.cancel();

  expect(rig.page.cancelledFrames).toEqual([FIRST_FRAME_HANDLE]);
  expect(vi.getTimerCount()).toBe(0);
  rig.page.paint();
  expectNoPrefetchAfterFallbackDelay(rig);
});

test('a newer snapshot before the first frame cancels the frame the previous one queued', () => {
  const rig = setupPrefetch('none');

  rig.schedule('snapshot-1');
  rig.schedule('snapshot-2');

  expect(rig.page.cancelledFrames).toEqual([FIRST_FRAME_HANDLE]);
  paintAndExpectPrefetch(rig, 'snapshot-2');
});

test('a snapshot that lost its claim on the screen is not prefetched', () => {
  const rig = setupPrefetch('none');
  rig.isStillWanted.mockReturnValue(false);

  rig.schedule('snapshot-1');
  rig.page.paint();
  vi.advanceTimersByTime(FALLBACK_DELAY_MS);

  expect(rig.isStillWanted.mock.calls).toEqual([['snapshot-1']]);
  expect(rig.prefetch).not.toHaveBeenCalled();
});

test('the page idle callback is asked with the 2000 ms timeout and no fallback timer is armed', () => {
  const rig = setupPrefetch('both');
  rig.schedule('snapshot-1');
  expect(rig.page.idleOptions()).toBeUndefined();

  rig.page.paint();

  expect(rig.page.idleOptions()).toStrictEqual(IDLE_REQUEST);
  expect(vi.getTimerCount()).toBe(0);
  expect(rig.prefetch).not.toHaveBeenCalled();
  rig.page.runIdle();
  expect(rig.isStillWanted.mock.calls).toEqual([['snapshot-1']]);
  expect(rig.prefetch).toHaveBeenCalledTimes(1);
});

test('cancelling after the first frame cancels the idle callback the page holds', () => {
  const rig = setupPrefetch('both');
  rig.schedule('snapshot-1');
  rig.page.paint();

  rig.cancel();

  expect(rig.page.cancelledIdle).toEqual([FIRST_IDLE_HANDLE]);
  expect(rig.page.cancelledFrames).toEqual([]);
  rig.page.runIdle();
  expect(rig.isStillWanted).not.toHaveBeenCalled();
  expect(rig.prefetch).not.toHaveBeenCalled();
});

test('a page without cancelIdleCallback leaves the idle callback held and the cancel still holds', () => {
  const rig = setupPrefetch('requestOnly');
  rig.schedule('snapshot-1');
  rig.page.paint();

  rig.cancel();

  expect(rig.page.idleOptions()).toStrictEqual(IDLE_REQUEST);
  expect(rig.page.cancelledIdle).toEqual([]);
  rig.page.runIdle();
  expect(rig.isStillWanted.mock.calls).toEqual([]);
  expect(rig.prefetch).not.toHaveBeenCalled();
});

test('cancel touches nothing before any schedule and after the prefetch has run', () => {
  const rig = setupPrefetch('none');

  rig.cancel();
  expect(rig.page.cancelledFrames).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);

  rig.schedule('snapshot-1');
  rig.page.paint();
  vi.advanceTimersByTime(FALLBACK_DELAY_MS);
  rig.cancel();

  expect(rig.page.cancelledFrames).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  expect(rig.prefetch).toHaveBeenCalledTimes(1);
});

test('two accepted snapshots prefetch once each, in the order they were scheduled', () => {
  const rig = setupPrefetch('none');

  for (const snapshotKey of ['snapshot-1', 'snapshot-2']) {
    rig.schedule(snapshotKey);
    rig.page.paint();
    vi.advanceTimersByTime(FALLBACK_DELAY_MS);
  }

  expect(rig.isStillWanted.mock.calls).toEqual([['snapshot-1'], ['snapshot-2']]);
  expect(rig.prefetch).toHaveBeenCalledTimes(2);
});
