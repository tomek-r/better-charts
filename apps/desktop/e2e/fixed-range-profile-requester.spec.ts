import { test, expect } from '@playwright/test';
import { withFakeClock, type FakeClock } from './helpers/fakeClock';
import { createFakeMarketDataPort, liveProfileResultFor, profileResultFor } from './helpers/fakeMarketDataPort';
import { createFakeToolHost } from './helpers/fakeToolHost';
import {
  DEFAULT_PROFILE_REQUEST_PARAMS,
  FixedRangeProfileRequester,
  SLOW_PROFILE_SPINNER_DELAY_MS,
} from '../src/features/tools/fixedRangeProfile/requests/fixedRangeProfileRequester';
import type { FixedRangeProfileState } from '../src/features/tools/fixedRangeProfile/profileState';
import type { FixedRangeProfileRange } from '../src/features/tools/fixedRangeProfile/fixedRangeProfileRange';
import type { TickProfileRequest } from '../src/features/bridge/marketDataPort';
import type { LiveProfileResult } from '../src/shared/bridge/types';

/**
 * The request side of the fixed range profile, with a fake clock and a fake market data
 * port: throttling, the pending-request wait, stale-result rejection, disposal, the clip
 * of the request end to the quote time that opens a live window, and the live results
 * that replace the periodic reload.
 */

const SYMBOL = 'DEMO.TEST';
const THROTTLE_MS = 2000;
/** Two refresh periods: the reload returns only once the host's live results have stopped. */
const LIVE_RESULT_FRESH_MS = 4000;
/** How often the host folds a quote into the live window while it keeps it open. */
const LIVE_TICK_MS = THROTTLE_MS / 2;
const PENDING_MAX_MS = 300_000;
const SPINNER_DELAY_MS = SLOW_PROFILE_SPINNER_DELAY_MS;
const RANGE: FixedRangeProfileRange = { fromMs: 1_000_000, endMs: 9_000_000 };
/** A range whose end the quote time already passed, so nothing about it is live. */
const CLOSED_RANGE: FixedRangeProfileRange = { fromMs: 1_000_000, endMs: 3_000_000 };
const QUOTE_TIME_MS = 5_000_000;
/** How far past the loaded window a live result folds: inside RANGE, past its clip to the quote time. */
const LIVE_STEP_MS = 60_000;
/** The live window the drawing's own request opened, which the host names its live results by. */
const LIVE_KEY = 'the-drawing';

const resultFor = (window: { fromMs: number; endMs: number }, symbol = SYMBOL) => profileResultFor(window, symbol);
/** A live result of the window, published for the live window the drawing holds. */
const liveResultFor = (window: { fromMs: number; endMs: number }, symbol = SYMBOL) =>
  liveProfileResultFor(window, symbol, LIVE_KEY);
/** A live result of the request's window, folded `LIVE_STEP_MS` past the end it loaded. */
const liveResultOf = (request: { fromMs: number; endMs: number }, symbol = SYMBOL) =>
  liveResultFor({ fromMs: request.fromMs, endMs: request.endMs + LIVE_STEP_MS }, symbol);

function createRequester(committed: FixedRangeProfileRange | null = RANGE) {
  const market = createFakeMarketDataPort();
  const fakeHost = createFakeToolHost(market.port);
  fakeHost.setQuoteTime(QUOTE_TIME_MS);
  const state: FixedRangeProfileState = { range: null, hit: {} };
  let committedRange = committed;
  const requester = new FixedRangeProfileRequester(fakeHost.host, market.port, state, () => committedRange);
  return {
    requester,
    state,
    errors: fakeHost.errors,
    market,
    setCommittedRange: (range: FixedRangeProfileRange | null) => {
      committedRange = range;
    },
  };
}

/** A requester whose first request for RANGE already came back, with the request it awaited. */
function createSettledRequester(committed: FixedRangeProfileRange | null = RANGE) {
  const created = createRequester(committed);
  created.requester.requestProfile(RANGE);
  const [request] = created.market.requests;
  created.market.publisher.publishTickProfile(resultFor(request));
  return { ...created, request };
}

/** A settled requester whose same-window reload is still awaited while a live result painted its window. */
function createRequesterAwaitingReload() {
  const settled = createSettledRequester();
  settled.requester.requestProfile(RANGE, { keepProfile: true });
  const live = liveResultOf(settled.request);
  settled.market.publisher.publishTickProfileLive(live);
  return { ...settled, live };
}

/** A requester whose request for RANGE still loads while a throttled refresh waits behind it. */
function createRequesterAwaitingRefresh() {
  const { requester, market } = createRequester();
  requester.requestProfile(RANGE);
  requester.requestThrottledRefresh(RANGE);
  return { requester, market };
}

test('the request end is clipped to the quote time and the live window keeps running to the range end', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    expect(market.requests).toEqual([
      {
        symbol: SYMBOL,
        fromMs: RANGE.fromMs,
        endMs: QUOTE_TIME_MS,
        liveUntilMs: RANGE.endMs,
        ...DEFAULT_PROFILE_REQUEST_PARAMS,
      },
    ]);
    expect(state.range).toEqual({ fromMs: RANGE.fromMs, toMs: QUOTE_TIME_MS });
  }));

test('a range that closed before the quote time asks for a one-off profile', () =>
  withFakeClock(() => {
    const { requester, market } = createRequester(CLOSED_RANGE);
    requester.requestProfile(CLOSED_RANGE);
    expect(market.requests).toEqual([
      { symbol: SYMBOL, fromMs: CLOSED_RANGE.fromMs, endMs: CLOSED_RANGE.endMs, ...DEFAULT_PROFILE_REQUEST_PARAMS },
    ]);
  }));

test('a result for the awaited request is painted, a result for any other request is ignored', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    const [request] = market.requests;
    market.publisher.publishTickProfile(resultFor({ ...request, endMs: request.endMs + 1 }));
    market.publisher.publishTickProfile(resultFor({ ...request, fromMs: request.fromMs + 1 }));
    market.publisher.publishTickProfile(resultFor(request, 'OTHER'));
    expect(state.profile).toBeUndefined();
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBeDefined();
  }));

test('a result that arrives after its request was abandoned is ignored', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    const [request] = market.requests;
    requester.abandonPendingRequest();
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBeUndefined();
  }));

test('a result of an earlier request is ignored once a newer request replaced it', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    requester.requestProfile({ fromMs: RANGE.fromMs + 1000, endMs: RANGE.endMs });
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    expect(state.profile).toBeUndefined();
    market.publisher.publishTickProfile(resultFor(market.requests[1]));
    expect(state.profile).toBeDefined();
  }));

test('a live result after the awaited one is painted at once and moves the range end', () =>
  withFakeClock(() => {
    const { market, state, request } = createSettledRequester();
    const live = liveResultOf(request);
    market.publisher.publishTickProfileLive(live);
    expect(state.profile).toBe(live);
    expect(state.range).toEqual({ fromMs: request.fromMs, toMs: live.endMs });
    // The awaited end moved with the paint, so the full result of the older window no longer belongs here.
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBe(live);
  }));

test('a live result for a window that has not settled yet is ignored', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfileLive(liveResultOf(market.requests[0]));
    expect(state.profile).toBeUndefined();
  }));

test('live results keep painting while a reload of the same window is awaited', () =>
  withFakeClock(() => {
    const { state, request, live } = createRequesterAwaitingReload();
    expect(state.profile).toBe(live);
    expect(state.range).toEqual({ fromMs: request.fromMs, toMs: live.endMs });
  }));

test('a reload that ends before the painted live result settles without taking the profile back', () =>
  withFakeClock(() => {
    const { market, state, request, live } = createRequesterAwaitingReload();
    market.publisher.publishTickProfile(resultFor(market.requests[1]));
    expect(state.profile).toBe(live);
    const newer = liveResultFor({ fromMs: request.fromMs, endMs: live.endMs + LIVE_STEP_MS });
    market.publisher.publishTickProfileLive(newer);
    expect(state.profile).toBe(newer);
  }));

test('a live result is ignored while a request that cleared the profile is awaited', () =>
  withFakeClock(() => {
    const { requester, market, state, request } = createSettledRequester();
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfileLive(liveResultOf(request));
    expect(state.profile).toBeUndefined();
  }));

/** Live results that do not continue this drawing's awaited window inside the committed range it belongs to. */
const STRAY_LIVE_RESULTS: ReadonlyArray<{
  name: string;
  live: (request: TickProfileRequest) => LiveProfileResult;
}> = [
  { name: 'of another symbol', live: (request) => liveResultOf(request, 'OTHER') },
  {
    name: 'starting at another instant',
    live: (request) => liveResultFor({ fromMs: request.fromMs + 1, endMs: request.endMs + LIVE_STEP_MS }),
  },
  { name: 'that folds no newer instant', live: (request) => liveResultFor(request) },
  {
    name: 'past the committed range end',
    live: (request) => liveResultFor({ fromMs: request.fromMs, endMs: RANGE.endMs + 1 }),
  },
];

for (const { name, live } of STRAY_LIVE_RESULTS) {
  test(`a live result ${name} is ignored`, () =>
    withFakeClock(() => {
      const { market, state, request } = createSettledRequester();
      const painted = state.profile;
      market.publisher.publishTickProfileLive(live(request));
      expect(state.profile).toBe(painted);
      expect(state.range).toEqual({ fromMs: request.fromMs, toMs: request.endMs });
    }));
}

test('a cancelled or failed event for the awaited request abandons it, one for another request does not', () =>
  withFakeClock(() => {
    const { requester, market, state, errors } = createRequester();
    requester.requestProfile(RANGE);
    const [request] = market.requests;
    market.publisher.publishTickProfileError({ ...request, endMs: request.endMs + 1, message: 'other' });
    market.publisher.publishTickProfileCancelled({ ...request, fromMs: request.fromMs + 1 });
    expect(errors).toEqual([]);
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBeDefined();

    state.profile = undefined;
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfileError({ ...request, message: 'boom' });
    expect(errors).toEqual(['boom']);
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBeUndefined();

    requester.requestProfile(RANGE);
    market.publisher.publishTickProfileCancelled(request);
    market.publisher.publishTickProfile(resultFor(request));
    expect(state.profile).toBeUndefined();
  }));

test('many refreshes within the throttle window coalesce into one request', () =>
  withFakeClock((clock) => {
    const { requester, market } = createRequester();
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    for (let refresh = 0; refresh < 20; refresh += 1) {
      requester.requestThrottledRefresh(RANGE);
      clock.advance(50);
    }
    expect(market.requests).toHaveLength(1);
    clock.advance(THROTTLE_MS);
    expect(market.requests).toHaveLength(2);
    clock.advance(THROTTLE_MS * 5);
    expect(market.requests).toHaveLength(2);
  }));

test('live results hold the 2 s reload back until 4 s after the last one, then the reload is sent', () =>
  withFakeClock((clock) => {
    const { requester, market, request } = createSettledRequester();
    requester.requestThrottledRefresh(RANGE);
    let foldedEndMs = request.endMs;
    for (let elapsedMs = 0; elapsedMs < LIVE_RESULT_FRESH_MS; elapsedMs += LIVE_TICK_MS) {
      clock.advance(LIVE_TICK_MS);
      foldedEndMs += 1;
      market.publisher.publishTickProfileLive(liveResultFor({ fromMs: request.fromMs, endMs: foldedEndMs }));
      requester.requestThrottledRefresh(RANGE);
    }
    expect(market.requests).toHaveLength(1);
    clock.advance(LIVE_RESULT_FRESH_MS - 1);
    expect(market.requests).toHaveLength(1);
    clock.advance(1);
    expect(market.requests).toHaveLength(2);
  }));

test('a refresh never replaces a request still loading after a minute and resumes at the normal cadence after the result', () =>
  withFakeClock((clock) => {
    const { requester, market } = createRequesterAwaitingRefresh();
    clock.advance(60_000);
    expect(market.requests).toHaveLength(1);
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    clock.advance(THROTTLE_MS);
    expect(market.requests).toHaveLength(2);
    market.publisher.publishTickProfile(resultFor(market.requests[1]));
    requester.requestThrottledRefresh(RANGE);
    clock.advance(THROTTLE_MS);
    expect(market.requests).toHaveLength(3);
  }));

test('a refresh recovers from a lost terminal event only after the five minute safety net', () =>
  withFakeClock((clock) => {
    const { market } = createRequesterAwaitingRefresh();
    clock.advance(PENDING_MAX_MS - 1);
    expect(market.requests).toHaveLength(1);
    clock.advance(THROTTLE_MS);
    expect(market.requests).toHaveLength(2);
  }));

test('a refresh for a range the chart no longer holds is dropped', () =>
  withFakeClock((clock) => {
    const { requester, market, setCommittedRange } = createRequester();
    requester.requestThrottledRefresh(RANGE);
    setCommittedRange({ ...RANGE, endMs: RANGE.endMs + 1 });
    clock.advance(THROTTLE_MS);
    expect(market.requests).toHaveLength(0);
    expect(clock.pendingTimerCount()).toBe(0);
  }));

test('dispose clears the refresh timer and unsubscribes from the port', () =>
  withFakeClock((clock) => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    requester.requestThrottledRefresh(RANGE);
    // The refresh timer and the slow-load spinner countdown.
    expect(clock.pendingTimerCount()).toBe(2);
    requester.dispose();
    expect(clock.pendingTimerCount()).toBe(0);
    clock.advance(PENDING_MAX_MS * 2);
    expect(market.requests).toHaveLength(1);
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    expect(state.profile).toBeUndefined();
  }));

type Created = ReturnType<typeof createRequester>;

/** Long past the delay, the indicator never showed and nothing is scheduled. */
function expectNeverShown(state: FixedRangeProfileState, clock: FakeClock): void {
  clock.advance(SPINNER_DELAY_MS * 2);
  expect(state.loadingIndicator).toBeFalsy();
  expect(clock.pendingTimerCount()).toBe(0);
}

/** The indicator stays hidden for the delay minus 1 ms, then shows. */
function expectIndicatorAtDelay({ state }: Created, clock: FakeClock): void {
  clock.advance(SPINNER_DELAY_MS - 1);
  expect(state.loadingIndicator).toBeFalsy();
  clock.advance(1);
  expect(state.loadingIndicator).toBe(true);
}

test('the loading indicator shows once the awaited request has been pending for 6 seconds', () =>
  withFakeClock((clock) => {
    const created = createRequester();
    created.requester.requestProfile(RANGE);
    expectIndicatorAtDelay(created, clock);
    created.requester.dispose();
  }));

for (const [name, settle] of [
  ['a result', ({ market }: Created) => market.publisher.publishTickProfile(resultFor(market.requests[0]))],
  [
    'an error',
    ({ market }: Created) => market.publisher.publishTickProfileError({ ...market.requests[0], message: 'boom' }),
  ],
  ['a cancellation', ({ market }: Created) => market.publisher.publishTickProfileCancelled(market.requests[0])],
  ['an abandon', ({ requester }: Created) => requester.abandonPendingRequest()],
  ['a range delete', ({ requester }: Created) => requester.cancelRequest()],
] as const) {
  test(`${name} hides the loading indicator and stops its repaint loop`, () =>
    withFakeClock((clock) => {
      const created = createRequester();
      created.requester.requestProfile(RANGE);
      clock.advance(SPINNER_DELAY_MS);
      expect(created.state.loadingIndicator).toBe(true);
      expect(clock.pendingTimerCount()).toBeGreaterThan(0);
      settle(created);
      expect(created.state.loadingIndicator).toBeFalsy();
      expect(clock.pendingTimerCount()).toBe(0);
      created.requester.dispose();
    }));
}

test('a result before 6 seconds never shows the loading indicator', () =>
  withFakeClock((clock) => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    clock.advance(SPINNER_DELAY_MS - 1);
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    expectNeverShown(state, clock);
  }));

/** Replaces the request once the indicator is visible and reports whether it is still visible. */
function indicatorVisibleAfterReplacing(replacement: FixedRangeProfileRange): boolean | undefined {
  let visible: boolean | undefined;
  withFakeClock((clock) => {
    const { requester, state } = createRequester();
    requester.requestProfile(RANGE);
    clock.advance(SPINNER_DELAY_MS);
    expect(state.loadingIndicator).toBe(true);
    requester.requestProfile(replacement, { keepProfile: true });
    visible = state.loadingIndicator;
    requester.dispose();
  });
  return visible;
}

test('a request for another range hides the indicator, a same-range replacement keeps it', () => {
  expect(indicatorVisibleAfterReplacing({ fromMs: RANGE.fromMs + 1000, endMs: RANGE.endMs })).toBeFalsy();
  expect(indicatorVisibleAfterReplacing(RANGE)).toBe(true);
});

/** Replaces the request 5 s into the countdown and returns how long after the original send the indicator shows. */
function indicatorShowsAfterReplacement(replacement: FixedRangeProfileRange): number {
  let elapsed = 5000;
  withFakeClock((clock) => {
    const { requester, state } = createRequester();
    requester.requestProfile(RANGE);
    clock.advance(5000);
    requester.requestProfile(replacement, { keepProfile: true });
    while (!state.loadingIndicator && elapsed < SPINNER_DELAY_MS * 3) {
      clock.advance(1);
      elapsed += 1;
    }
    requester.dispose();
  });
  return elapsed;
}

test('a same-range replacement keeps the original countdown, another range restarts it', () => {
  expect(indicatorShowsAfterReplacement({ ...RANGE, endMs: RANGE.endMs - 1 })).toBe(SPINNER_DELAY_MS);
  expect(indicatorShowsAfterReplacement({ fromMs: RANGE.fromMs + 1000, endMs: RANGE.endMs })).toBe(
    5000 + SPINNER_DELAY_MS,
  );
});

test('a kept-profile refresh follows the same 6 second rule', () =>
  withFakeClock((clock) => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfile(resultFor(market.requests[0]));
    requester.requestProfile(RANGE, { keepProfile: true });
    expectIndicatorAtDelay({ state } as Created, clock);
    expect(state.profile).toBeDefined();
    requester.dispose();
  }));

test('a window with nothing to request shows no indicator and leaves no timer', () =>
  withFakeClock((clock) => {
    const { requester, state } = createRequester();
    requester.requestProfile(RANGE);
    requester.requestProfile({ fromMs: QUOTE_TIME_MS + 1, endMs: RANGE.endMs });
    expectNeverShown(state, clock);
  }));

test('dispose clears the countdown and the visible indicator repaint loop', () =>
  withFakeClock((clock) => {
    const { requester, state } = createRequester();
    requester.requestProfile(RANGE);
    expect(clock.pendingTimerCount()).toBe(1);
    requester.dispose();
    expect(clock.pendingTimerCount()).toBe(0);

    const shown = createRequester();
    shown.requester.requestProfile(RANGE);
    clock.advance(SPINNER_DELAY_MS);
    expect(shown.state.loadingIndicator).toBe(true);
    shown.requester.dispose();
    expect(shown.state.loadingIndicator).toBeFalsy();
    expect(clock.pendingTimerCount()).toBe(0);
    expect(state.loadingIndicator).toBeFalsy();
  }));

test('renewing after a timeframe switch re-sends an unsettled request and leaves a loaded profile alone', () =>
  withFakeClock(() => {
    const { requester, market, state } = createRequester();
    requester.requestProfile(RANGE);
    market.publisher.publishTickProfileCancelled(market.requests[0]);
    requester.renewUnsettledRequest(RANGE);
    expect(market.requests).toHaveLength(2);
    market.publisher.publishTickProfile(resultFor(market.requests[1]));
    expect(state.profile).toBeDefined();
    requester.renewUnsettledRequest(RANGE);
    expect(market.requests).toHaveLength(2);
  }));
