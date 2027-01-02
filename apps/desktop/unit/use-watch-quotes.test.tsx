// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WatchQuote, WatchQuotesEvent } from '../src/shared/bridge/types';
import { useWatchQuotes } from '../src/features/watchlist/useWatchQuotes';
import { settle } from './helpers/watchlistPanel';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: bridge.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: bridge.listen }));

/** A watch-quotes listener as the mocked `listen` hands it to the hook. */
type EventHandler = (event: { readonly payload: WatchQuotesEvent }) => void;

/** The control that refuses a held watch_quotes request. */
interface HeldRequest {
  reject(reason: unknown): void;
}

/** The fake Tauri bridge of one case: recorded feed commands, live listeners and the refusals it holds. */
interface FakeBridge {
  /** Every symbol list the hook asked the feed for, in call order. */
  readonly requests: string[][];
  /** The bridge calls in order: `listen` or `invoke`. */
  readonly calls: string[];
  /** The watch-quotes listeners registered now. */
  readonly listeners: Set<EventHandler>;
  /** Makes every request for symbols reject with `reason`; undefined accepts them. */
  refuseRequests(reason: unknown): void;
  /** Makes every request for no symbols reject with `reason`; undefined accepts it. */
  refuseStops(reason: unknown): void;
  /** Makes listen reject with `reason`; undefined registers the listener. */
  refuseListen(reason: unknown): void;
  /** Holds the next listen answer until the returned function releases it. */
  holdNextListen(): () => void;
  /** Holds the next watch_quotes answer until the returned controls settle it. */
  holdNextRequest(): HeldRequest;
  /** Sends a watch-quotes payload to every live listener. */
  emit(payload: WatchQuotesEvent): void;
}

/** Builds the fake bridge one case runs against and points the mocked Tauri modules at it. */
function installBridge(): FakeBridge {
  const requests: string[][] = [];
  const calls: string[] = [];
  const listeners = new Set<EventHandler>();
  let requestRefusal: unknown;
  let stopRefusal: unknown;
  let listenRefusal: unknown;
  let heldListen: Promise<void> | undefined;
  let heldRequest: Promise<unknown> | undefined;

  bridge.listen.mockReset();
  bridge.invoke.mockReset();
  bridge.listen.mockImplementation((_event: string, handler: EventHandler) => {
    calls.push('listen');
    if (listenRefusal !== undefined) {
      return Promise.reject(listenRefusal);
    }
    const gate = heldListen;
    heldListen = undefined;
    const start = (): (() => void) => {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    };
    return gate === undefined ? Promise.resolve().then(start) : gate.then(start);
  });
  bridge.invoke.mockImplementation((_command: string, payload: { symbols: string[] }) => {
    calls.push('invoke');
    requests.push(payload.symbols);
    const refusal = payload.symbols.length === 0 ? stopRefusal : requestRefusal;
    if (refusal !== undefined) {
      return Promise.reject(refusal);
    }
    const gate = heldRequest;
    heldRequest = undefined;
    return gate ?? Promise.resolve(null);
  });

  return {
    requests,
    calls,
    listeners,
    refuseRequests(reason) {
      requestRefusal = reason;
    },
    refuseStops(reason) {
      stopRefusal = reason;
    },
    refuseListen(reason) {
      listenRefusal = reason;
    },
    holdNextListen() {
      let release = (): void => undefined;
      const promise = new Promise<void>((resolve) => {
        release = () => resolve();
      });
      heldListen = promise;
      return release;
    },
    holdNextRequest() {
      let fail = (_reason: unknown): void => undefined;
      const promise = new Promise<unknown>((_resolve, reject) => {
        fail = (reason) => reject(reason);
      });
      heldRequest = promise;
      return { reject: fail };
    },
    emit(payload) {
      for (const handler of [...listeners]) {
        handler({ payload });
      }
    },
  };
}

let feed: FakeBridge;

/** One quote the fake feed emits; a case overrides the fields it is about. */
function quoteFor(symbol: string, fields: Partial<WatchQuote> = {}): WatchQuote {
  return {
    lastPrice: '1.10010',
    timeMs: 1_700_000_000_000,
    isOpen: true,
    change: '5.5',
    changePercent: '5.50',
    ...fields,
    symbol,
  };
}

interface FeedProps {
  readonly symbols: readonly string[];
  readonly connected: boolean;
}

/** Mounts the hook over the fake bridge with the props a case starts from. */
function mountFeed(symbols: readonly string[], connected = true) {
  return renderHook((props: FeedProps) => useWatchQuotes(props.symbols, props.connected), {
    initialProps: { symbols, connected },
  });
}

/** Delivers a watch-quotes payload to the mounted hook inside act. */
function emitQuotes(payload: WatchQuotesEvent): void {
  act(() => {
    feed.emit(payload);
  });
}

/** Delivers the quotes of the listed symbols with no unavailable symbol. */
function emitQuoted(...quotes: WatchQuote[]): void {
  emitQuotes({ quotes, unavailable: [] });
}

/** Mounts a feed over the listed symbols and delivers the quotes of its first answer. */
async function mountQuotedFeed(...symbols: string[]) {
  const mounted = mountFeed(symbols);
  await settle();
  emitQuoted(...symbols.map((symbol) => quoteFor(symbol)));
  return mounted;
}

/** Expects the feed to have been asked for exactly these requests and to hold no live listener. */
function expectClosedFeed(requests: string[][]): void {
  expect(feed.requests).toEqual(requests);
  expect(feed.listeners.size).toBe(0);
}

/** Shows the text of a refused start, then proves the next start over a new list clears it. */
async function expectRefusalCleared(refuse: (reason: unknown) => void, text: string): Promise<void> {
  refuse(text);
  const { result, rerender } = mountFeed(['EURUSD']);
  await settle();
  expect(result.current.error).toBe(text);

  refuse(undefined);
  rerender({ symbols: ['GBPUSD'], connected: true });
  await settle();

  expect(result.current.error).toBeUndefined();
}

beforeEach(() => {
  feed = installBridge();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('no feed starts while disconnected or without a symbol', async () => {
  mountFeed(['EURUSD'], false);
  mountFeed([], true);
  await settle();

  expect(feed.calls).toEqual([]);
});

test('the listener is registered before the sorted watch_quotes request', async () => {
  const release = feed.holdNextListen();
  mountFeed(['USDJPY', 'EURUSD']);
  await settle();
  expect(feed.requests).toEqual([]);

  release();
  await settle();

  expect(feed.calls).toEqual(['listen', 'invoke']);
  expect(feed.requests).toEqual([['EURUSD', 'USDJPY']]);
});

test('an equal symbol list in a new array keeps the running feed', async () => {
  const { rerender } = mountFeed(['EURUSD', 'GBPUSD']);
  await settle();

  rerender({ symbols: ['GBPUSD', 'EURUSD'], connected: true });
  await settle();

  expect(feed.calls).toEqual(['listen', 'invoke']);
  expect(feed.requests).toEqual([['EURUSD', 'GBPUSD']]);
});

test('a changed symbol set unlistens, stops the old feed and starts over', async () => {
  const { rerender } = mountFeed(['EURUSD', 'GBPUSD']);
  await settle();

  rerender({ symbols: ['EURUSD', 'XAUUSD'], connected: true });
  await settle();

  expect(feed.requests).toEqual([['EURUSD', 'GBPUSD'], [], ['EURUSD', 'XAUUSD']]);
  expect(feed.calls).toEqual(['listen', 'invoke', 'invoke', 'listen', 'invoke']);
  expect(feed.listeners.size).toBe(1);
});

test('disconnecting stops the feed and forgets every quote', async () => {
  const { result, rerender } = await mountQuotedFeed('EURUSD');

  rerender({ symbols: ['EURUSD'], connected: false });
  await settle();

  expect(result.current.quotes.size).toBe(0);
  expectClosedFeed([['EURUSD'], []]);
});

test('no disconnected render ever shows a quote after one arrived', async () => {
  const renders: { readonly connected: boolean; readonly quoted: boolean }[] = [];
  const { rerender } = renderHook(
    (props: FeedProps) => {
      const quotes = useWatchQuotes(props.symbols, props.connected);
      renders.push({ connected: props.connected, quoted: quotes.quotes.size > 0 });
      return quotes;
    },
    { initialProps: { symbols: ['EURUSD'], connected: true } },
  );
  await settle();
  emitQuoted(quoteFor('EURUSD'));

  rerender({ symbols: ['EURUSD'], connected: false });
  await settle();

  expect(renders.some((render) => render.connected && render.quoted)).toBe(true);
  const disconnected = renders.filter((render) => !render.connected);
  expect(disconnected.length).toBeGreaterThan(0);
  expect(disconnected.filter((render) => render.quoted)).toEqual([]);
});

test('a changed list keeps the quotes of the symbols still in it', async () => {
  const { result, rerender } = await mountQuotedFeed('EURUSD', 'GBPUSD');

  rerender({ symbols: ['EURUSD', 'XAUUSD'], connected: true });
  await settle();

  expect(result.current.quotes.has('EURUSD')).toBe(true);
  expect(result.current.quotes.has('GBPUSD')).toBe(false);
});

test('a changed list keeps the unavailable symbols still in it and drops the others', async () => {
  const { result, rerender } = await mountQuotedFeed('EURUSD', 'NOPE', 'GONE');
  emitQuotes({ quotes: [], unavailable: ['NOPE', 'GONE'] });

  rerender({ symbols: ['EURUSD', 'NOPE'], connected: true });
  await settle();

  expect(result.current.unavailable.has('NOPE')).toBe(true);
  expect(result.current.unavailable.has('GONE')).toBe(false);
});

test('a later event replaces the quote of its symbol and keeps the others', async () => {
  const { result } = await mountQuotedFeed('EURUSD', 'GBPUSD');
  const updated = quoteFor('EURUSD', { lastPrice: '1.20000' });
  emitQuoted(updated);

  expect(result.current.quotes.get('EURUSD')).toEqual(updated);
  expect(result.current.quotes.get('GBPUSD')).toEqual(quoteFor('GBPUSD'));
});

test('an unavailable symbol leaves the quotes', async () => {
  const { result } = await mountQuotedFeed('EURUSD', 'NOPE');
  emitQuotes({ quotes: [], unavailable: ['NOPE'] });

  expect(result.current.quotes.has('NOPE')).toBe(false);
  expect(result.current.unavailable.has('NOPE')).toBe(true);
  expect(result.current.quotes.has('EURUSD')).toBe(true);
});

test('a quoted symbol leaves the unavailable set', async () => {
  const { result } = mountFeed(['EURUSD', 'NOPE']);
  await settle();
  emitQuotes({ quotes: [], unavailable: ['NOPE'] });
  emitQuoted(quoteFor('NOPE'));

  expect(result.current.unavailable.has('NOPE')).toBe(false);
  expect(result.current.quotes.get('NOPE')).toEqual(quoteFor('NOPE'));
});

test('a rejected request shows its text and the next start clears it', async () => {
  await expectRefusalCleared(feed.refuseRequests, 'MT5 is not connected.');
});

test('a failed listener shows its text and the next start clears it', async () => {
  await expectRefusalCleared(feed.refuseListen, 'The watch-quotes listener could not start.');
});

test('unmounting unlistens and stops the feed with an empty request', async () => {
  const { unmount } = mountFeed(['EURUSD']);
  await settle();

  unmount();
  await settle();

  expectClosedFeed([['EURUSD'], []]);
});

test('a listener that resolves after the unmount is removed without a request', async () => {
  const release = feed.holdNextListen();
  const { unmount } = mountFeed(['EURUSD']);
  unmount();
  release();
  await settle();

  expectClosedFeed([[]]);
});

test('a request that settles after its session ended sets no error', async () => {
  const held = feed.holdNextRequest();
  const { result, rerender } = mountFeed(['EURUSD']);
  await settle();

  rerender({ symbols: ['GBPUSD'], connected: true });
  await settle();
  held.reject('the old feed failed');
  await settle();

  expect(result.current.error).toBeUndefined();
  expect(result.current.quotes.size).toBe(0);
  expect(feed.requests).toEqual([['EURUSD'], [], ['GBPUSD']]);
});

test('a failed stop request of the ended session sets no error', async () => {
  const { result, rerender } = mountFeed(['EURUSD']);
  await settle();
  feed.refuseStops('the stop was refused');

  rerender({ symbols: ['GBPUSD'], connected: true });
  await settle();

  expect(result.current.error).toBeUndefined();
  expect(feed.requests).toEqual([['EURUSD'], [], ['GBPUSD']]);
});

test('fifty mounts and unmounts leave no live listener and end with an empty request', async () => {
  for (let round = 0; round < 50; round += 1) {
    const { unmount } = mountFeed(['EURUSD']);
    await settle();
    unmount();
  }
  await settle();

  expect(feed.listeners.size).toBe(0);
  expect(feed.requests[feed.requests.length - 1]).toEqual([]);
  expect(feed.requests.filter((symbols) => symbols.length === 0).length).toBe(50);
});
