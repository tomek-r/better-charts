// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { createIdlePrefetch } from '../src/features/bridge/market/idlePrefetch';

/** Which of the two idle scheduling functions the simulated page offers. */
interface IdleAvailability {
  readonly requestIdleCallback: boolean;
  readonly cancelIdleCallback: boolean;
}

/** The pages a case can simulate: both idle functions, only the request, or neither. */
const WITH_IDLE: IdleAvailability = { requestIdleCallback: true, cancelIdleCallback: true };
const WITH_IDLE_WITHOUT_CANCEL: IdleAvailability = { requestIdleCallback: true, cancelIdleCallback: false };
const WITHOUT_IDLE: IdleAvailability = { requestIdleCallback: false, cancelIdleCallback: false };

/** The page's scheduling functions, driven by hand so no prefetch waits on real time. */
interface PageScheduler {
  /** The ids `cancelAnimationFrame` received, in call order. */
  readonly cancelledFrames: (number | undefined)[];
  /** The ids `cancelIdleCallback` received, in call order. */
  readonly cancelledIdle: (number | undefined)[];
  /** The options every idle callback was requested with, in request order. */
  readonly idleOptions: (IdleRequestOptions | undefined)[];
  /** How many animation frames were requested and have not run yet. */
  readonly pendingFrames: number;
  /** How many idle callbacks were requested and have not run yet. */
  readonly pendingIdle: number;
  /** Runs the oldest pending animation frame. */
  runFrame(): void;
  /** Runs the oldest pending idle callback. */
  runIdle(): void;
}

const IDLE_DEADLINE: IdleDeadline = { didTimeout: false, timeRemaining: () => 0 };

function installScheduler(availability: IdleAvailability): PageScheduler {
  const frames: FrameRequestCallback[] = [];
  const idleCallbacks: IdleRequestCallback[] = [];
  const cancelledFrames: (number | undefined)[] = [];
  const cancelledIdle: (number | undefined)[] = [];
  const idleOptions: (IdleRequestOptions | undefined)[] = [];
  let nextFrame = 1;
  let nextIdle = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    const id = nextFrame;
    nextFrame += 1;
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    cancelledFrames.push(id);
  });
  vi.stubGlobal(
    'requestIdleCallback',
    availability.requestIdleCallback
      ? (callback: IdleRequestCallback, options?: IdleRequestOptions) => {
          idleCallbacks.push(callback);
          idleOptions.push(options);
          const id = nextIdle;
          nextIdle += 1;
          return id;
        }
      : undefined,
  );
  vi.stubGlobal(
    'cancelIdleCallback',
    availability.cancelIdleCallback
      ? (id: number) => {
          cancelledIdle.push(id);
        }
      : undefined,
  );
  return {
    cancelledFrames,
    cancelledIdle,
    idleOptions,
    get pendingFrames() {
      return frames.length;
    },
    get pendingIdle() {
      return idleCallbacks.length;
    },
    runFrame(): void {
      const callback = frames.shift();
      if (callback === undefined) {
        throw new Error('no animation frame was pending');
      }
      callback(0);
    },
    runIdle(): void {
      const callback = idleCallbacks.shift();
      if (callback === undefined) {
        throw new Error('no idle callback was pending');
      }
      callback(IDLE_DEADLINE);
    },
  };
}

interface PrefetchRig {
  readonly scheduler: PageScheduler;
  /** What the prefetch asked of its collaborators, in call order. */
  readonly events: readonly string[];
  /** Accepts one snapshot, the way a page that arrived accepts it. */
  schedule(dataKey: string): void;
  /** Cancels the pending prefetch, the way a selection change or teardown does. */
  cancel(): void;
}

/** A prefetch on a page of the given shape; `wanted` is what `isStillWanted` answers. */
function startPrefetch(availability: IdleAvailability, wanted = true): PrefetchRig {
  const scheduler = installScheduler(availability);
  const events: string[] = [];
  const isStillWanted = vi.fn<(dataKey: string) => boolean>((dataKey) => {
    events.push(`wanted:${dataKey}`);
    return wanted;
  });
  const prefetch = vi.fn<() => void>(() => {
    events.push('prefetch');
  });
  const idlePrefetch = createIdlePrefetch({ isStillWanted, prefetch });
  return {
    scheduler,
    events,
    schedule: (dataKey) => idlePrefetch.schedule(dataKey),
    cancel: () => idlePrefetch.cancel(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('the prefetch runs only after the frame and the idle callback have both finished', () => {
  const { scheduler, events, schedule } = startPrefetch(WITH_IDLE);

  schedule('page-1');
  expect(scheduler.pendingFrames).toBe(1);
  expect(scheduler.pendingIdle).toBe(0);
  expect(events).toEqual([]);

  scheduler.runFrame();
  expect(scheduler.pendingIdle).toBe(1);
  expect(scheduler.idleOptions).toStrictEqual([{ timeout: 2000 }]);
  expect(events).toEqual([]);

  scheduler.runIdle();
  expect(events).toEqual(['wanted:page-1', 'prefetch']);
});

test('the prefetch falls back to a 200ms timer where requestIdleCallback is missing', () => {
  vi.useFakeTimers();
  const { scheduler, events, schedule } = startPrefetch(WITHOUT_IDLE);

  schedule('page-2');
  scheduler.runFrame();
  expect(scheduler.idleOptions).toEqual([]);

  // One millisecond short of the fallback delay nothing has run yet.
  vi.advanceTimersByTime(199);
  expect(events).toEqual([]);

  vi.advanceTimersByTime(1);
  expect(events).toEqual(['wanted:page-2', 'prefetch']);
});

test('cancelling before the frame runs drops the animation frame', () => {
  const { scheduler, events, schedule, cancel } = startPrefetch(WITH_IDLE);

  schedule('page-3');
  cancel();

  expect(scheduler.cancelledFrames).toEqual([1]);
  expect(scheduler.cancelledIdle).toEqual([]);
  expect(scheduler.pendingIdle).toBe(0);
  expect(events).toEqual([]);
});

test('cancelling after the frame has run drops the idle callback and mutes the late one', () => {
  const { scheduler, events, schedule, cancel } = startPrefetch(WITH_IDLE);

  schedule('page-4');
  scheduler.runFrame();
  cancel();

  expect(scheduler.cancelledIdle).toEqual([1]);
  expect(scheduler.cancelledFrames).toEqual([]);

  // The page had already queued the callback, and running it still must not prefetch.
  scheduler.runIdle();
  expect(events).toEqual([]);
});

test('a newer snapshot cancels the prefetch the previous snapshot scheduled', () => {
  const { scheduler, events, schedule } = startPrefetch(WITH_IDLE);

  schedule('page-5');
  scheduler.runFrame();
  schedule('page-6');

  expect(scheduler.cancelledIdle).toEqual([1]);
  expect(scheduler.cancelledFrames).toEqual([]);

  scheduler.runFrame();
  scheduler.runIdle();
  expect(events).toEqual([]);
  scheduler.runIdle();
  expect(events).toEqual(['wanted:page-6', 'prefetch']);
});

test('a snapshot the page no longer wants is not prefetched', () => {
  const { scheduler, events, schedule } = startPrefetch(WITH_IDLE, false);

  schedule('page-7');
  scheduler.runFrame();
  scheduler.runIdle();

  expect(events).toEqual(['wanted:page-7']);
});

test('cancelling the fallback timer stops the prefetch it would have run', () => {
  vi.useFakeTimers();
  const { scheduler, events, schedule, cancel } = startPrefetch(WITHOUT_IDLE);

  schedule('page-8');
  scheduler.runFrame();
  cancel();
  vi.advanceTimersByTime(200);

  expect(events).toEqual([]);
});

test('cancelling before the frame runs leaves the fallback timer alone', () => {
  vi.useFakeTimers();
  const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
  const { scheduler, schedule, cancel } = startPrefetch(WITHOUT_IDLE);

  schedule('page-9');
  cancel();

  expect(scheduler.cancelledFrames).toEqual([1]);
  expect(clearTimeoutSpy).not.toHaveBeenCalled();
});

test('cancelling with nothing scheduled does nothing and can be repeated', () => {
  const { scheduler, events, schedule, cancel } = startPrefetch(WITH_IDLE);

  expect(() => cancel()).not.toThrow();
  schedule('page-10');
  cancel();
  cancel();

  expect(scheduler.cancelledFrames).toEqual([1]);
  expect(events).toEqual([]);
});

test('cancelling without cancelIdleCallback on the page leaves the idle callback muted', () => {
  const { scheduler, events, schedule, cancel } = startPrefetch(WITH_IDLE_WITHOUT_CANCEL);

  schedule('page-11');
  scheduler.runFrame();

  expect(() => cancel()).not.toThrow();
  scheduler.runIdle();
  expect(events).toEqual([]);
});
