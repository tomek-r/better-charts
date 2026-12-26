// @vitest-environment jsdom
import type { Event as TauriEvent, UnlistenFn } from '@tauri-apps/api/event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { brokerListsSymbol } from '../src/features/bridge/market/brokerSymbolList';
import type { BrokerSymbol, SymbolSearchResult } from '../src/shared/bridge/types';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';

/** The symbol on screen and the other symbol the broker's search answers name. */
const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';

/** The one page of results a lookup asks the bridge for. */
const LOOKUP_LIMIT = 20;

/** The lookup gives up when the bridge has not answered for this long. */
const LOOKUP_TIMEOUT_MS = 8000;

/** The command that starts a search and the event its answer arrives on. */
const SEARCH_COMMAND = 'search_symbols';
const SEARCH_EVENT = 'symbol-search-result';

/** Enough promise turns for one lookup's queue, listen, request and cleanup reactions to run. */
const REACTION_TURNS = 20;

/** What a lookup hands `listen`: the event carries a search answer. */
type SearchListener = (event: TauriEvent<SymbolSearchResult>) => void;

/** The one `listen` signature the lookup uses: a named event and the handler it subscribes. */
type ListenForSearch = (event: string, handler: SearchListener) => Promise<UnlistenFn>;

/** The event module's `listen` as the test drives it, so a case controls when a subscription resolves. */
const eventBus = vi.hoisted(() => ({
  listen: vi.fn<ListenForSearch>(),
}));

vi.mock('@tauri-apps/api/event', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tauri-apps/api/event')>();
  return { ...actual, listen: eventBus.listen };
});

/** One registration the lookup left on the event bus, until it unlistens. */
interface SearchRegistration {
  readonly event: string;
  readonly handler: SearchListener;
}

/** The page's event bus as the lookup sees it: the listeners it asked for and the events it was given. */
interface SearchInbox {
  /** Every event name the lookup subscribed to, oldest first. */
  readonly asked: string[];
  /** How many times the lookup called an unlisten it was handed. */
  readonly unlistened: { count: number };
  /** Publishes one event to the listeners registered for it, the way Tauri does. */
  publish(event: string, payload: SymbolSearchResult): void;
}

/** One broker symbol as the search reports it; only the name matters to a lookup. */
function brokerSymbol(symbol: string): BrokerSymbol {
  return {
    symbol,
    description: symbol,
    digits: 5,
    tickSize: '0.00001',
    pointSize: '0.00001',
    contractSize: '100000',
    volumeMin: '0.01',
    volumeMax: '100',
    volumeStep: '0.01',
    stopsLevel: 0,
    freezeLevel: 0,
    fillingMode: 1,
    orderMode: 1,
    expirationMode: 1,
    tradeExecution: 1,
    tradeMode: 4,
  };
}

/** One search answer on the bridge's event: the query it belongs to and the symbols it found. */
function searchAnswer(query: string, symbols: readonly string[]): SymbolSearchResult {
  return { source: 'live', query, symbols: symbols.map(brokerSymbol) };
}

/** Installs a fresh event bus for the case and returns it. */
function installSearchInbox(): SearchInbox {
  const asked: string[] = [];
  const unlistened = { count: 0 };
  const registrations = new Map<number, SearchRegistration>();
  let nextId = 1;
  eventBus.listen.mockImplementation((event, handler) => {
    const id = nextId;
    nextId += 1;
    asked.push(event);
    registrations.set(id, { event, handler });
    return Promise.resolve(() => {
      unlistened.count += 1;
      registrations.delete(id);
    });
  });
  return {
    asked,
    unlistened,
    publish(event, payload) {
      for (const [id, registration] of registrations) {
        if (registration.event === event) {
          registration.handler({ event, id, payload });
        }
      }
    },
  };
}

/** A promise a case settles itself, so a listener can resolve after the lookup's timeout. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value) => settle(value) };
}

/** What became of one lookup: the answers it gave, or the reasons it failed. */
interface LookupFollower {
  readonly answers: boolean[];
  readonly rejections: unknown[];
}

/** Follows a lookup without awaiting it, so a case can see that it has not settled yet. */
function tally(promise: Promise<boolean>): LookupFollower {
  const answers: boolean[] = [];
  const rejections: unknown[] = [];
  void promise.then(
    (answer) => answers.push(answer),
    (reason: unknown) => rejections.push(reason),
  );
  return { answers, rejections };
}

/** The single host call a lookup of `symbol` leaves: the query and the page it asked for. */
function searchCall(symbol: string): TauriCall {
  return { command: SEARCH_COMMAND, payload: { query: symbol, limit: LOOKUP_LIMIT } };
}

/** Lets every promise reaction a lookup chains run, without advancing any timer. */
async function flushReactions(): Promise<void> {
  for (let turn = 0; turn < REACTION_TURNS; turn += 1) {
    await Promise.resolve();
  }
}

let host: TauriHost;
let inbox: SearchInbox;

beforeEach(() => {
  inbox = installSearchInbox();
  host = createTauriHost({ [SEARCH_COMMAND]: () => undefined });
});

afterEach(() => {
  host.restore();
  eventBus.listen.mockReset();
  vi.useRealTimers();
});

/** Starts a lookup of `symbol` and lets it subscribe and send its request. */
async function startLookup(symbol: string): Promise<LookupFollower> {
  const follower = tally(brokerListsSymbol(symbol));
  await flushReactions();
  return follower;
}

/** Publishes one search answer on the bridge's event and lets the lookup react. */
async function answerSearch(payload: SymbolSearchResult): Promise<void> {
  inbox.publish(SEARCH_EVENT, payload);
  await flushReactions();
}

/** Answers the lookup in flight for `symbol` with a search that holds `symbols`. */
async function answerLookup(symbol: string, symbols: readonly string[]): Promise<void> {
  await answerSearch(searchAnswer(symbol, symbols));
}

test('a listed symbol answers true from the search the bridge sends for its query', async () => {
  const follower = await startLookup(EURUSD);

  expect(inbox.asked).toEqual([SEARCH_EVENT]);
  expect(host.calls).toEqual([searchCall(EURUSD)]);
  expect(follower.answers).toEqual([]);

  await answerLookup(EURUSD, [GBPUSD, EURUSD]);

  expect(follower.answers).toEqual([true]);
  expect(follower.rejections).toEqual([]);
  expect(inbox.unlistened.count).toBe(1);
});

test('the listener is registered before the search request leaves', async () => {
  const eventsWhenRequested: string[] = [];
  host.replies[SEARCH_COMMAND] = () => {
    eventsWhenRequested.push(...inbox.asked);
    return undefined;
  };

  const follower = await startLookup(EURUSD);
  await answerLookup(EURUSD, [EURUSD]);

  expect(eventsWhenRequested).toEqual([SEARCH_EVENT]);
  expect(follower.answers).toEqual([true]);
});

const SYMBOL_CASES: readonly { name: string; symbols: readonly string[]; listed: boolean }[] = [
  { name: 'only the queried symbol', symbols: [EURUSD], listed: true },
  { name: 'the queried symbol beside another', symbols: [GBPUSD, EURUSD], listed: true },
  { name: 'only another symbol', symbols: [GBPUSD], listed: false },
  { name: 'no symbol at all', symbols: [], listed: false },
];

for (const symbolCase of SYMBOL_CASES) {
  test(`a search listing ${symbolCase.name} answers ${symbolCase.listed}`, async () => {
    const follower = await startLookup(EURUSD);

    await answerLookup(EURUSD, symbolCase.symbols);

    expect(follower.answers).toEqual([symbolCase.listed]);
    expect(follower.rejections).toEqual([]);
  });
}

test('a search answer for another query leaves the lookup waiting for its own', async () => {
  const follower = await startLookup(EURUSD);

  await answerSearch(searchAnswer(GBPUSD, [EURUSD]));
  expect(follower.answers).toEqual([]);

  await answerLookup(EURUSD, [EURUSD]);
  expect(follower.answers).toEqual([true]);
});

test('two lookups of one symbol in flight share the first lookup', async () => {
  const first = brokerListsSymbol(EURUSD);
  const second = brokerListsSymbol(EURUSD);
  expect(second).toBe(first);
  const follower = tally(first);

  await flushReactions();
  expect(host.calls).toEqual([searchCall(EURUSD)]);

  await answerLookup(EURUSD, [EURUSD]);
  expect(follower.answers).toEqual([true]);
  expect(host.calls).toEqual([searchCall(EURUSD)]);
});

test('a lookup that has settled is not shared with a later lookup of the same symbol', async () => {
  const first = await startLookup(EURUSD);
  await answerLookup(EURUSD, [EURUSD]);
  expect(first.answers).toEqual([true]);

  const second = await startLookup(EURUSD);
  expect(host.calls).toEqual([searchCall(EURUSD), searchCall(EURUSD)]);

  await answerLookup(EURUSD, [GBPUSD]);
  expect(second.answers).toEqual([false]);
  expect(second.rejections).toEqual([]);
});

test('a lookup of another symbol waits for the one in flight to settle', async () => {
  const firstFollower = await startLookup(EURUSD);
  const secondFollower = tally(brokerListsSymbol(GBPUSD));
  await flushReactions();

  expect(host.calls).toEqual([searchCall(EURUSD)]);
  expect(inbox.asked).toEqual([SEARCH_EVENT]);

  await answerLookup(EURUSD, [EURUSD]);
  expect(firstFollower.answers).toEqual([true]);
  expect(host.calls).toEqual([searchCall(EURUSD), searchCall(GBPUSD)]);

  await answerLookup(GBPUSD, [GBPUSD]);
  expect(secondFollower.answers).toEqual([true]);
});

test('a search the bridge refuses answers false and drops the listener', async () => {
  host.replies[SEARCH_COMMAND] = () => {
    throw new Error('bridge is down');
  };

  const follower = await startLookup(EURUSD);

  expect(follower.answers).toEqual([false]);
  expect(follower.rejections).toEqual([]);
  expect(inbox.unlistened.count).toBe(1);
});

test('a refused search still lets the queued symbol take its turn', async () => {
  host.replies[SEARCH_COMMAND] = (payload) => {
    if (payload.query === EURUSD) {
      throw new Error('bridge is down');
    }
    return undefined;
  };
  const first = tally(brokerListsSymbol(EURUSD));
  const second = tally(brokerListsSymbol(GBPUSD));

  await flushReactions();
  expect(first.answers).toEqual([false]);
  expect(host.calls).toEqual([searchCall(EURUSD), searchCall(GBPUSD)]);

  await answerLookup(GBPUSD, [GBPUSD]);
  expect(second.answers).toEqual([true]);
});

test('an unanswered lookup gives up only when the eight seconds have passed', async () => {
  vi.useFakeTimers();
  const follower = await startLookup(EURUSD);
  expect(vi.getTimerCount()).toBe(1);

  await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS - 1);
  await flushReactions();
  expect(follower.answers).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);
  await flushReactions();

  expect(follower.answers).toEqual([false]);
  expect(follower.rejections).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  expect(inbox.unlistened.count).toBe(1);
});

test('an answered lookup leaves no timeout pending', async () => {
  vi.useFakeTimers();
  const follower = await startLookup(EURUSD);
  expect(vi.getTimerCount()).toBe(1);

  await answerLookup(EURUSD, [EURUSD]);

  expect(follower.answers).toEqual([true]);
  expect(vi.getTimerCount()).toBe(0);
});

test('a listener that arrives after the timeout is dropped without a request', async () => {
  vi.useFakeTimers();
  const pendingListen = deferred<UnlistenFn>();
  eventBus.listen.mockImplementationOnce(() => pendingListen.promise);
  const unlisten = vi.fn<UnlistenFn>();

  const follower = await startLookup(EURUSD);
  await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS);
  await flushReactions();
  expect(follower.answers).toEqual([false]);

  pendingListen.resolve(unlisten);
  await flushReactions();

  expect(unlisten).toHaveBeenCalledTimes(1);
  expect(host.calls).toEqual([]);
  expect(follower.rejections).toEqual([]);
});

test('a listener the page refuses answers false without a request', async () => {
  eventBus.listen.mockImplementationOnce(() => Promise.reject(new Error('no event bus')));

  const follower = await startLookup(EURUSD);

  expect(follower.answers).toEqual([false]);
  expect(follower.rejections).toEqual([]);
  expect(host.calls).toEqual([]);
});

test('a listener that throws while subscribing answers false', async () => {
  eventBus.listen.mockImplementationOnce(() => {
    throw new Error('no event bus');
  });

  const follower = await startLookup(EURUSD);

  expect(follower.answers).toEqual([false]);
  expect(follower.rejections).toEqual([]);
});
