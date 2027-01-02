// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { useSymbolSearchTarget, type SymbolSearchTarget } from '../src/features/symbol-search/SymbolSearchProvider';
import { WatchlistPanel } from '../src/features/watchlist/WatchlistPanel';
import type { Watchlist, WatchlistEntry } from '../src/features/watchlist/watchlists';
import { registerPerCaseTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';
import { createWatchlistWindow, settle } from './helpers/watchlistPanel';

/** The account key the panel scopes its lists by, as the traded account names it. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The storage entry the account the panel showed last is kept in, which no case may inherit. */
const REMEMBERED_ACCOUNT_KEY = 'better-charts.watchlist-account';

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
  host = registered;
});

afterEach(() => {
  localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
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
