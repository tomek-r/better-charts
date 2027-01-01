// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Watchlist, WatchlistEntry } from '../src/features/watchlist/watchlists';
import { createTauriWatchlistsBackend, type WatchlistsBackend } from '../src/features/watchlist/watchlistsBackend';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';

/** The message the reader refuses an answer this build cannot read with. */
const UNREADABLE_MESSAGE = 'The saved watchlists could not be read';

/** The account every call of the cases answers for. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The saved list the cases rename, activate and change. */
const LIST_ID = 'list-1';

/** The name the cases give a list. */
const LIST_NAME = 'Indices';

/** The rows the cases create a list with and save. */
const ROWS: readonly WatchlistEntry[] = [
  { kind: 'section', title: 'Majors', isCollapsed: true },
  { kind: 'symbol', symbol: 'EURUSD' },
];

/** The one list the load command answers with. */
const SAVED_LIST: Watchlist = { watchlistId: LIST_ID, name: 'Majors', isActive: true, entries: ROWS };

/** The list the create command answers with: the one it just appended and made active. */
const CREATED_LIST: Watchlist = { watchlistId: 'list-2', name: LIST_NAME, isActive: true, entries: ROWS };

/** What the simulated host answers the six commands with. */
const REPLIES = {
  load_watchlists: () => [SAVED_LIST],
  create_watchlist: () => CREATED_LIST,
  rename_watchlist: () => null,
  activate_watchlist: () => null,
  delete_watchlist: () => null,
  save_watchlist_entries: () => null,
};

/** One call of the backend: what it sends, and what it answers. */
interface BackendCase {
  readonly name: string;
  /** Makes the call on the backend of the desktop app and answers its result. */
  readonly send: (backend: WatchlistsBackend) => Promise<unknown>;
  /** The one call the simulated host must receive, with exactly its payload. */
  readonly call: TauriCall;
  /** What the call answers: the reply read as a list, or nothing at all. */
  readonly result: unknown;
}

/** The six calls of the backend, one for each command the Rust side answers. */
const BACKEND_CASES: readonly BackendCase[] = [
  {
    name: 'load',
    send: (backend) => backend.load(ACCOUNT_KEY),
    call: { command: 'load_watchlists', payload: { accountKey: ACCOUNT_KEY } },
    result: [SAVED_LIST],
  },
  {
    name: 'create',
    send: (backend) => backend.create(ACCOUNT_KEY, LIST_NAME, ROWS),
    call: {
      command: 'create_watchlist',
      payload: { accountKey: ACCOUNT_KEY, name: LIST_NAME, entries: ROWS },
    },
    result: CREATED_LIST,
  },
  {
    name: 'rename',
    send: (backend) => backend.rename(ACCOUNT_KEY, LIST_ID, LIST_NAME),
    call: {
      command: 'rename_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: LIST_ID, name: LIST_NAME },
    },
    result: undefined,
  },
  {
    name: 'activate',
    send: (backend) => backend.activate(ACCOUNT_KEY, LIST_ID),
    call: {
      command: 'activate_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: LIST_ID },
    },
    result: undefined,
  },
  {
    name: 'remove',
    send: (backend) => backend.remove(ACCOUNT_KEY, LIST_ID),
    call: {
      command: 'delete_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: LIST_ID },
    },
    result: undefined,
  },
  {
    name: 'saveEntries',
    send: (backend) => backend.saveEntries(ACCOUNT_KEY, LIST_ID, ROWS),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: LIST_ID, entries: ROWS },
    },
    result: undefined,
  },
];

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost(REPLIES);
});

afterEach(() => {
  host.restore();
});

for (const backendCase of BACKEND_CASES) {
  test(`${backendCase.name} sends ${backendCase.call.command} and nothing else`, async () => {
    const answer = await backendCase.send(createTauriWatchlistsBackend());

    expect(answer).toEqual(backendCase.result);
    expect(host.calls).toEqual([backendCase.call]);
  });
}

test('load rejects with the reader message when the answer is no saved list', async () => {
  host.replies.load_watchlists = () => [];
  const backend = createTauriWatchlistsBackend();

  await expect(backend.load(ACCOUNT_KEY)).rejects.toThrow(UNREADABLE_MESSAGE);
});

test('create rejects with the reader message when the answer is no saved list', async () => {
  host.replies.create_watchlist = () => ({ watchlistId: LIST_ID });
  const backend = createTauriWatchlistsBackend();

  await expect(backend.create(ACCOUNT_KEY, LIST_NAME, ROWS)).rejects.toThrow(UNREADABLE_MESSAGE);
});
