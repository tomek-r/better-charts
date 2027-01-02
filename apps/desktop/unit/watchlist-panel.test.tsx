// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useSymbolSearchTarget, type SymbolSearchTarget } from '../src/features/symbol-search/SymbolSearchProvider';
import { WatchlistPanel } from '../src/features/watchlist/WatchlistPanel';
import type { Watchlist, WatchlistEntry } from '../src/features/watchlist/watchlists';
import type { WatchQuote } from '../src/shared/bridge/types';
import { registerPerCaseTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';
import { stubDialogEnvironment } from './helpers/watchlistNameDialog';
import { createWatchlistWindow, settle } from './helpers/watchlistPanel';

/** The account key the panel scopes its lists by, as the traded account names it. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The storage entry the account the panel showed last is kept in, which no case may inherit. */
const REMEMBERED_ACCOUNT_KEY = 'better-charts.watchlist-account';

/** The storage entry the visible price columns are kept in, which no case may inherit either. */
const REMEMBERED_COLUMNS_KEY = 'better-charts.watchlist-columns';

/** The bridge event the feed pushes the shown list's quotes on. */
const QUOTE_EVENT = 'watch-quotes';

const EURUSD: WatchlistEntry = { kind: 'symbol', symbol: 'EURUSD' };
const GBPUSD: WatchlistEntry = { kind: 'symbol', symbol: 'GBPUSD' };
const AAPL: WatchlistEntry = { kind: 'symbol', symbol: 'AAPL' };

/** One saved list of the host: the id its commands name it by, its name, its rows, whether it is shown. */
function listOf(watchlistId: string, name: string, entries: readonly WatchlistEntry[], isActive = true): Watchlist {
  return { watchlistId, name, isActive, entries };
}

/** The list every case starts on unless it names another: the majors, both symbols it holds. */
const MAJORS = listOf('list-1', 'Majors', [EURUSD, GBPUSD]);

/** The list the several-list case makes active, whose rows alone the panel may show. */
const TECH = listOf('list-2', 'Tech', [AAPL]);

/** The list that case puts first, which the account does not show. */
const HIDDEN_MAJORS = listOf('list-1', 'Majors', [EURUSD], false);

/** The lists the account holds unless a case loads others. */
const START_LISTS: readonly Watchlist[] = [MAJORS];

let host: TauriHost;

registerPerCaseTauriHost((registered) => {
  registered.replies.load_watchlists = () => START_LISTS;
  registered.replies.save_watchlist_entries = () => null;
  registered.replies.watch_quotes = () => null;
  host = registered;
});

beforeEach(() => {
  stubDialogEnvironment();
});

afterEach(() => {
  // The tree leaves before its stubbed globals do, so no unmount runs in a document without them.
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
  localStorage.removeItem(REMEMBERED_COLUMNS_KEY);
});

/** Renders `content` — the panel, or a probe beside it — for the traded account of a connected session. */
function mountConnected(content: ReactNode): void {
  const view = createWatchlistWindow();
  view.session.stores.account.setField('account', TRADED_ACCOUNT);
  view.connect();
  view.mount(content);
}

/** Names the open search's target on the page, which the panel itself never shows. */
function SearchTargetProbe() {
  const target = useSymbolSearchTarget();
  return <p>{targetName(target)}</p>;
}

/** What one search target names: its own name, or the account of the list a pick would land in. */
function targetName(target: SymbolSearchTarget): string {
  return typeof target === 'string' ? target : `list of ${target.accountKey}`;
}

/** Every save the host received, in the order the panel sent them. */
function savesOf(): TauriCall[] {
  return host.calls.filter((call) => call.command === 'save_watchlist_entries');
}

/** The symbols of every quote request the panel sent its feed, in the order it sent them. */
function feedSymbols(): unknown[] {
  return host.calls.filter((call) => call.command === 'watch_quotes').map((call) => call.payload.symbols);
}

/** A quote of `symbol` at `lastPrice`, as the feed publishes it. */
function quoteOf(symbol: string, lastPrice: string): WatchQuote {
  return { symbol, lastPrice, timeMs: 1_700_000_000_000, isOpen: true, change: '0.0010', changePercent: '0.10' };
}

/** Presses the control of `role` named `name`, as a pointer does. */
function press(role: 'button' | 'menuitemradio' | 'menuitemcheckbox', name: string | RegExp): void {
  act(() => {
    screen.getByRole(role, { name }).click();
  });
}

/** The price cells of the row of one symbol, in the order the row draws them. */
function priceCellsOf(symbol: string): Element[] {
  return [...screen.getByRole('button', { name: symbol }).querySelectorAll('.watchlist-row-price')];
}

/** The Tauri internals the simulated host keeps its event plugin in. */
type StubTauriInternals = {
  readonly __TAURI_INTERNALS__: { invoke: (command: string, payload?: Record<string, unknown>) => unknown };
};

/**
 * Records every IPC call the app makes from now on: the simulated host answers the event plugin's own
 * listen and unlisten calls itself, so the calls a case watches the listener by are gathered here.
 */
function recordIpcCalls(): TauriCall[] {
  const internals = (window as unknown as StubTauriInternals).__TAURI_INTERNALS__;
  const send = internals.invoke;
  const calls: TauriCall[] = [];
  internals.invoke = (command, payload) => {
    calls.push({ command, payload: payload ?? {} });
    return send(command, payload);
  };
  return calls;
}

/** The recorded calls of one event-plugin command for one bridge event, in the order the app sent them. */
function eventPluginCalls(calls: readonly TauriCall[], command: string, event: string): TauriCall[] {
  return calls.filter((call) => call.command === command && call.payload.event === event);
}

test('a session without an account says how to connect and sends no command', async () => {
  const view = createWatchlistWindow();
  view.mount(<WatchlistPanel />);
  await settle();

  expect(screen.getByText('Connect MetaTrader 5 to see the watchlists of your account.')).toBeTruthy();
  expect(host.calls).toEqual([]);
});

test('the panel says it is loading and shows the active list once the load answers', async () => {
  let answerLoads: (lists: readonly Watchlist[]) => void = () => undefined;
  const pendingLoads = new Promise<readonly Watchlist[]>((resolve) => {
    answerLoads = resolve;
  });
  host.replies.load_watchlists = () => pendingLoads;
  mountConnected(<WatchlistPanel />);

  expect(screen.getByRole('status').textContent).toBe('Loading watchlists');

  answerLoads([MAJORS]);
  await settle();

  expect(screen.getByRole('button', { name: 'Current list: Majors' })).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

test('a refused load says why and the retry loads the list', async () => {
  host.replies.load_watchlists = () => {
    throw 'Saved watchlists are unavailable';
  };
  mountConnected(<WatchlistPanel />);
  await settle();

  expect(screen.getByRole('alert').textContent ?? '').toContain('Saved watchlists are unavailable');

  host.replies.load_watchlists = () => [MAJORS];
  act(() => {
    screen.getByRole('button', { name: 'Try again' }).click();
  });
  await settle();

  expect(screen.getByRole('button', { name: 'Current list: Majors' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('the panel shows the rows of the active list and none of the first one', async () => {
  host.replies.load_watchlists = () => [HIDDEN_MAJORS, TECH];
  mountConnected(<WatchlistPanel />);
  await settle();

  expect(screen.getByRole('button', { name: 'Current list: Tech' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'AAPL' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'EURUSD' })).toBeNull();
});

test('a removal saves the rows of the active list without the symbol', async () => {
  mountConnected(<WatchlistPanel />);
  await settle();

  act(() => {
    screen.getByRole('button', { name: 'Remove EURUSD' }).click();
  });
  await settle();

  expect(savesOf()).toEqual([
    {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-1', entries: [GBPUSD] },
    },
  ]);
});

test('the add button is disabled while the session is not connected and opens the search once it is', async () => {
  const view = createWatchlistWindow();
  view.session.stores.account.setField('account', TRADED_ACCOUNT);
  view.mount(
    <>
      <WatchlistPanel />
      <SearchTargetProbe />
    </>,
  );
  await settle();

  const addButton = screen.getByRole('button', { name: 'Add symbol' });
  expect(addButton).toHaveProperty('disabled', true);

  act(() => {
    view.connect();
  });
  expect(addButton).toHaveProperty('disabled', false);

  act(() => {
    addButton.click();
  });
  expect(screen.getByText(`list of ${ACCOUNT_KEY}`)).toBeTruthy();
});

test('the panel asks the feed for its active list only once the session is connected', async () => {
  const view = createWatchlistWindow();
  view.session.stores.account.setField('account', TRADED_ACCOUNT);
  view.mount(<WatchlistPanel />);
  await settle();

  expect(feedSymbols()).toEqual([]);

  act(() => {
    view.connect();
  });
  await settle();

  expect(feedSymbols()).toEqual([['EURUSD', 'GBPUSD']]);
});

test('a quote the feed pushes fills the row of its symbol', async () => {
  mountConnected(<WatchlistPanel />);
  await settle();

  await act(async () => {
    await host.emit('watch-quotes', { quotes: [quoteOf('EURUSD', '1.2345')], unavailable: [] });
  });

  const row = screen.getByRole('button', { name: 'EURUSD' });
  expect(within(row).getByText('1.2345')).not.toBeNull();
});

test('a list the account switches to asks the feed for the symbols of that list', async () => {
  let lists: readonly Watchlist[] = [MAJORS, listOf('list-2', 'Tech', [AAPL], false)];
  host.replies.load_watchlists = () => lists;
  host.replies.activate_watchlist = () => {
    lists = [HIDDEN_MAJORS, TECH];
    return null;
  };
  mountConnected(<WatchlistPanel />);
  await settle();

  press('button', 'Current list: Majors');
  press('menuitemradio', 'Tech');
  await settle();

  expect(feedSymbols().at(-1)).toEqual(['AAPL']);
});

test('unmounting the panel ends its feed with an empty request and leaves no listener behind', async () => {
  const ipcCalls = recordIpcCalls();
  mountConnected(<WatchlistPanel />);
  await settle();

  cleanup();
  await settle();

  expect(feedSymbols().at(-1)).toEqual([]);
  const listens = eventPluginCalls(ipcCalls, 'plugin:event|listen', QUOTE_EVENT);
  const unlistens = eventPluginCalls(ipcCalls, 'plugin:event|unlisten', QUOTE_EVENT);
  expect(listens).not.toHaveLength(0);
  expect(unlistens).toHaveLength(listens.length);
});

test('a refused feed request says why under the header and leaves the rows usable', async () => {
  host.replies.watch_quotes = () => {
    throw 'Quotes are unavailable';
  };
  mountConnected(<WatchlistPanel />);
  await settle();

  expect(screen.getByRole('status').textContent).toBe('Quotes are unavailable');
  expect(screen.getByRole('button', { name: 'GBPUSD' }).getAttribute('aria-disabled')).toBeNull();
});

test('settings hides a column from headings and rows, remembers it and ends its sort', async () => {
  mountConnected(<WatchlistPanel />);
  await settle();

  press('button', 'Last');
  expect(screen.getByRole('button', { name: 'Last, sorted ascending' })).toBeTruthy();

  press('button', 'Settings');
  const menu = screen.getByRole('menu', { name: 'Columns' });
  const checked = within(menu)
    .getAllByRole('menuitemcheckbox')
    .map((row) => row.getAttribute('aria-checked'));
  expect(checked).toEqual(['true', 'true', 'true']);

  press('menuitemcheckbox', 'Last');

  expect(screen.getByRole('menu', { name: 'Columns' })).toBe(menu);
  expect(screen.queryByRole('button', { name: /^Last/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
  expect(priceCellsOf('EURUSD')).toHaveLength(2);

  press('menuitemcheckbox', 'Last');
  expect(screen.getByRole('button', { name: 'Last' })).toBeTruthy();

  press('menuitemcheckbox', 'Last');
  cleanup();
  mountConnected(<WatchlistPanel />);
  await settle();

  expect(screen.queryByRole('button', { name: /^Last/ })).toBeNull();
  expect(priceCellsOf('EURUSD')).toHaveLength(2);
});

test('Escape closes the columns menu and hands the focus back to the settings button', async () => {
  mountConnected(<WatchlistPanel />);
  await settle();

  press('button', 'Settings');
  const firstRow = screen.getByRole('menuitemcheckbox', { name: 'Last' });
  expect(document.activeElement).toBe(firstRow);

  act(() => {
    fireEvent.keyDown(firstRow, { key: 'Escape' });
  });

  expect(screen.queryByRole('menu', { name: 'Columns' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }));
});
