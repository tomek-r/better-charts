import { test, expect } from '@playwright/test';
import { createFakeMarketDataPort, liveProfileResultFor, profileResultFor } from './helpers/fakeMarketDataPort';
import type { TickProfileRequest } from '../src/features/bridge/marketDataPort';
import { DEFAULT_PROFILE_REQUEST_PARAMS } from '../src/features/tools/fixedRangeProfile/requests/fixedRangeProfileRequester';
import { holdSharedTickProfileQueue } from '../src/features/tools/fixedRangeProfile/requests/sharedTickProfileQueue';
import { TickProfileRequestQueue } from '../src/features/tools/fixedRangeProfile/requests/tickProfileRequestQueue';

/**
 * The queue that lets many drawings share a backend that computes one tick profile at a time: it sends
 * one request, holds the others in their arrival order, and frees the backend when the load in flight
 * ends. The windows are told apart by their end, so every assertion names one request exactly, and each
 * request carries the live key of the drawing that asked, which is what its live results are named by.
 * Every tool of one market data port holds the same queue, because two queues would cancel one another.
 */

const SYMBOL = 'DEMO.TEST';
const SAFETY_MS = 300_000;
const START_MS = Date.now();
/** How long the host is asked to keep a window live: past every end the requests here name. */
const LIVE_UNTIL_MS = START_MS + 600_000;

type Market = ReturnType<typeof createFakeMarketDataPort>;
type EndLoad = (market: Market, request: TickProfileRequest) => void;

const requestFor = (endMs: number): TickProfileRequest => ({
  symbol: SYMBOL,
  fromMs: START_MS,
  endMs,
  ...DEFAULT_PROFILE_REQUEST_PARAMS,
});
/** A request whose window the host keeps live, so the drawing that asked holds a live window of its own. */
const liveRequestFor = (endMs: number): TickProfileRequest => ({ ...requestFor(endMs), liveUntilMs: LIVE_UNTIL_MS });
/** A request as the backend receives it: the queue sends the live key of the drawing that asked. */
const sentBy = (ownerId: string, request: TickProfileRequest): TickProfileRequest => ({ ...request, liveKey: ownerId });

const FIRST = requestFor(START_MS + 60_000);
const SECOND = requestFor(START_MS + 120_000);
const REPLACEMENT = requestFor(START_MS + 180_000);
const LIVE_FIRST = liveRequestFor(FIRST.endMs);
const LIVE_SECOND = liveRequestFor(SECOND.endMs);

function createQueue() {
  const market = createFakeMarketDataPort();
  let nowMs = START_MS;
  const queue = new TickProfileRequestQueue(market.port, () => nowMs);
  return {
    queue,
    market,
    /** Moves the injected clock the queue's safety net reads. */
    advanceTo: (timeMs: number) => {
      nowMs = timeMs;
    },
  };
}

/** Sends the first owner's request and the second owner's, so the second one waits its turn. */
function createTwoOwnerQueue() {
  const session = createQueue();
  session.queue.portFor('first').requestTickProfile(FIRST);
  session.queue.portFor('second').requestTickProfile(SECOND);
  return session;
}

const publishResult: EndLoad = (market, request) =>
  market.publisher.publishTickProfile(profileResultFor(request, SYMBOL));
const publishCancelled: EndLoad = (market, request) => market.publisher.publishTickProfileCancelled(request);
const publishFailed: EndLoad = (market, request) =>
  market.publisher.publishTickProfileError({ ...request, message: 'x' });

/** Every way the backend can end the load in flight. */
const OUTCOMES: ReadonlyArray<{ name: string; end: EndLoad }> = [
  { name: 'a result', end: publishResult },
  { name: 'a cancellation', end: publishCancelled },
  { name: 'an error', end: publishFailed },
];

/** Two owners whose sent requests left the host holding a live window each, the second one's load in flight. */
function createTwoLiveOwnerQueue() {
  const session = createQueue();
  session.queue.portFor('first').requestTickProfile(LIVE_FIRST);
  publishResult(session.market, LIVE_FIRST);
  session.queue.portFor('second').requestTickProfile(LIVE_SECOND);
  return session;
}

test('the first request is sent at once and the second owner waits its turn', () => {
  const { market } = createTwoOwnerQueue();
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
});

for (const { name, end } of OUTCOMES) {
  test(`${name} of the load in flight sends the waiting request`, () => {
    const { market } = createTwoOwnerQueue();
    end(market, FIRST);
    expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('second', SECOND)]);
  });
}

test('an event for another window leaves the queue as it is', () => {
  const { market } = createTwoOwnerQueue();
  publishCancelled(market, { ...FIRST, endMs: FIRST.endMs + 1 });
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
});

test('a live result frees nothing for the waiting request and still reaches the drawing that asked', () => {
  const session = createTwoOwnerQueue();
  const liveEnds: number[] = [];
  session.queue.portFor('second').onTickProfileLive((profile) => liveEnds.push(profile.endMs));
  const liveEndMs = FIRST.endMs + 1;
  const liveResult = liveProfileResultFor({ fromMs: FIRST.fromMs, endMs: liveEndMs }, SYMBOL, 'second');
  session.market.publisher.publishTickProfileLive(liveResult);
  // The host is still folding the live window, so the load in flight is not over and the second request still waits.
  expect(session.market.requests).toEqual([sentBy('first', FIRST)]);
  expect(liveEnds).toEqual([liveEndMs]);
});

test('a live result reaches only the owner its live key names, even for the very same window', () => {
  const session = createQueue();
  const heard: string[] = [];
  for (const ownerId of ['first', 'second']) {
    session.queue.portFor(ownerId).onTickProfileLive((profile) => heard.push(`${profile.liveKey}:${profile.endMs}`));
  }
  session.queue.portFor('first').requestTickProfile(LIVE_FIRST);
  publishResult(session.market, LIVE_FIRST);
  // The second owner opens a live window of its own over the same range.
  session.queue.portFor('second').requestTickProfile(LIVE_FIRST);
  const liveEndMs = LIVE_FIRST.endMs + 1;
  const live = liveProfileResultFor({ fromMs: LIVE_FIRST.fromMs, endMs: liveEndMs }, SYMBOL, 'first');
  session.market.publisher.publishTickProfileLive(live);
  session.market.publisher.publishTickProfileLive({ ...live, liveKey: 'second' });
  expect(heard).toEqual([`first:${liveEndMs}`, `second:${liveEndMs}`]);
});

test('releasing and cancelling an owner with a live window releases that key once and no other', () => {
  const session = createTwoLiveOwnerQueue();
  session.queue.release('first');
  session.queue.release('first');
  expect(session.market.releasedLiveKeys).toEqual(['first']);
  session.queue.portFor('second').cancelTickProfile();
  session.queue.portFor('second').cancelTickProfile();
  expect(session.market.releasedLiveKeys).toEqual(['first', 'second']);
});

test('an owner whose request had no live end holds no window to release', () => {
  const { queue, market } = createQueue();
  queue.portFor('first').requestTickProfile(FIRST);
  queue.release('first');
  queue.portFor('first').cancelTickProfile();
  queue.cancelInFlight();
  queue.dispose();
  expect(market.releasedLiveKeys).toEqual([]);
});

test('cancelInFlight releases every live window the drawings hold', () => {
  const session = createTwoLiveOwnerQueue();
  session.queue.cancelInFlight();
  expect(session.market.releasedLiveKeys).toEqual(['first', 'second']);
});

test('cancelInFlight releases the live windows even with no load in flight', () => {
  const session = createTwoLiveOwnerQueue();
  publishResult(session.market, LIVE_SECOND);
  session.queue.cancelInFlight();
  expect(session.market.releasedLiveKeys).toEqual(['first', 'second']);
  expect(session.market.cancelCount()).toBe(0);
});

test('dispose releases every live window the drawings hold', () => {
  const session = createTwoLiveOwnerQueue();
  session.queue.dispose();
  expect(session.market.releasedLiveKeys).toEqual(['first', 'second']);
});

test('clear forgets the live windows without releasing any', () => {
  const session = createTwoLiveOwnerQueue();
  session.queue.clear();
  session.queue.cancelInFlight();
  session.queue.dispose();
  expect(session.market.releasedLiveKeys).toEqual([]);
});

test('a waiting owner asks again and replaces its waiting request', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.portFor('second').requestTickProfile(REPLACEMENT);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
  publishResult(market, FIRST);
  expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('second', REPLACEMENT)]);
});

test('the owner in flight asks again at once, which replaces that load', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.portFor('first').requestTickProfile(REPLACEMENT);
  expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('first', REPLACEMENT)]);
  expect(market.cancelCount()).toBe(0);
});

test('cancelling the owner in flight sends the waiting request without a backend cancel', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.portFor('first').cancelTickProfile();
  expect(market.cancelCount()).toBe(0);
  expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('second', SECOND)]);
});

test('cancelling the owner in flight with nothing waiting sends one backend cancel and no request', () => {
  const { queue, market } = createQueue();
  queue.portFor('first').requestTickProfile(FIRST);
  queue.portFor('first').cancelTickProfile();
  expect(market.cancelCount()).toBe(1);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
});

test('cancelling a waiting owner sends nothing to the backend', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.portFor('second').cancelTickProfile();
  expect(market.cancelCount()).toBe(0);
  publishResult(market, FIRST);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
});

test('releasing a waiting owner drops its request without a backend cancel', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.release('second');
  publishResult(market, FIRST);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
  expect(market.cancelCount()).toBe(0);
});

test('clear forgets the load in flight and the waiting requests without a backend cancel', () => {
  const { queue, market } = createTwoOwnerQueue();
  queue.clear();
  expect(market.cancelCount()).toBe(0);
  publishResult(market, FIRST);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
  // Nothing is left to block the backend: the next request leaves at once.
  queue.portFor('third').requestTickProfile(REPLACEMENT);
  expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('third', REPLACEMENT)]);
});

test('cancelling the load in flight is the one backend cancel a reset sends', () => {
  const { queue, market } = createQueue();
  queue.portFor('first').requestTickProfile(FIRST);
  queue.cancelInFlight();
  expect(market.cancelCount()).toBe(1);
  queue.clear();
  expect(market.cancelCount()).toBe(1);
});

test('an in-flight request older than the safety net no longer blocks the queue', () => {
  const { queue, market, advanceTo } = createQueue();
  queue.portFor('first').requestTickProfile(FIRST);
  advanceTo(START_MS + SAFETY_MS);
  queue.portFor('second').requestTickProfile(SECOND);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
  advanceTo(START_MS + SAFETY_MS + 1);
  queue.portFor('second').requestTickProfile(SECOND);
  expect(market.requests).toEqual([sentBy('first', FIRST), sentBy('second', SECOND)]);
});

test('dispose unsubscribes, so a later event sends nothing', () => {
  const session = createTwoOwnerQueue();
  session.queue.dispose();
  publishResult(session.market, FIRST);
  expect(session.market.requests).toEqual([sentBy('first', FIRST)]);
});

test('two tools of one port share a queue, and it lives until both let go', () => {
  const market = createFakeMarketDataPort();
  const firstHold = holdSharedTickProfileQueue(market.port);
  const secondHold = holdSharedTickProfileQueue(market.port);
  expect(secondHold.queue).toBe(firstHold.queue);

  firstHold.queue.portFor('first').requestTickProfile(LIVE_FIRST);
  secondHold.queue.portFor('second').requestTickProfile(SECOND);
  expect(market.requests).toEqual([sentBy('first', LIVE_FIRST)]);

  // Letting go of one tool leaves the queue to the other one, whose request still waits its turn.
  firstHold.release();
  publishResult(market, LIVE_FIRST);
  expect(market.requests).toEqual([sentBy('first', LIVE_FIRST), sentBy('second', SECOND)]);

  // The last tool to let go disposes the queue: its live windows go and a later event sends nothing.
  secondHold.release();
  secondHold.release();
  expect(market.releasedLiveKeys).toEqual(['first']);
  publishResult(market, SECOND);
  expect(market.requests).toEqual([sentBy('first', LIVE_FIRST), sentBy('second', SECOND)]);
});

test('a tool that arrives after every holder let go starts on a queue of its own', () => {
  const market = createFakeMarketDataPort();
  const firstHold = holdSharedTickProfileQueue(market.port);
  firstHold.release();
  const secondHold = holdSharedTickProfileQueue(market.port);
  expect(secondHold.queue).not.toBe(firstHold.queue);
  secondHold.queue.portFor('first').requestTickProfile(FIRST);
  expect(market.requests).toEqual([sentBy('first', FIRST)]);
  secondHold.release();
  expect(market.cancelCount()).toBe(0);
});
