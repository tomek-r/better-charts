// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useWatchlists, type WatchlistsView } from '../src/features/watchlist/useWatchlists';
import type { Watchlist, WatchlistEntry } from '../src/features/watchlist/watchlists';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';

/** The account the mounted hook answers for. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The one command a load sends. */
const LOAD_CALL: TauriCall = { command: 'load_watchlists', payload: { accountKey: ACCOUNT_KEY } };

const EURUSD: WatchlistEntry = { kind: 'symbol', symbol: 'EURUSD' };
const AAPL: WatchlistEntry = { kind: 'symbol', symbol: 'AAPL' };
const MSFT: WatchlistEntry = { kind: 'symbol', symbol: 'MSFT' };
const USDJPY: WatchlistEntry = { kind: 'symbol', symbol: 'USDJPY' };
const USDCHF: WatchlistEntry = { kind: 'symbol', symbol: 'USDCHF' };

/** One saved list as the in-memory host keeps it. */
function listOf(
  watchlistId: string,
  name: string,
  isActive: boolean,
  entries: readonly WatchlistEntry[] = [],
): Watchlist {
  return { watchlistId, name, isActive, entries };
}

/** The same list, one the account does not show. */
function hidden(list: Watchlist): Watchlist {
  return { ...list, isActive: false };
}

/** The active list the account starts with. */
const MAJORS = listOf('list-1', 'Majors', true, [EURUSD]);

/** The list the account starts with alongside it, one it does not show. */
const TECH = listOf('list-2', 'Tech', false, [AAPL]);

/** The lists every case starts from, in list order. */
const START_LISTS = [MAJORS, TECH];

/** One section row of a case's lists. */
function sectionOf(title: string, isCollapsed = false): WatchlistEntry {
  return { kind: 'section', title, isCollapsed };
}

/** The section the section cases start with. */
const MAJORS_SECTION = sectionOf('Majors');

/** The list the section cases start with: a section heading one symbol. */
const SECTIONED = listOf('list-3', 'Sectioned', true, [MAJORS_SECTION, EURUSD]);

/** The lists the section cases start from. */
const SECTION_START: readonly Watchlist[] = [SECTIONED];

/** The text one command carries in `field`; a command that names no text is a bug in the hook. */
function textOf(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  if (typeof value !== 'string') {
    throw new Error(`the command carried no ${field}`);
  }
  return value;
}

/** The rows one command carries; a command that carries none is a bug in the hook. */
function rowsOf(payload: Record<string, unknown>): readonly WatchlistEntry[] {
  const rows = payload.entries;
  if (!Array.isArray(rows)) {
    throw new Error('the command carried no rows');
  }
  return rows as readonly WatchlistEntry[];
}

/** The in-memory backend of one case: an account's lists, changed the way the Rust side changes them. */
interface InMemoryWatchlists {
  readonly host: TauriHost;
  /** The lists the host holds now, in list order. */
  lists(): readonly Watchlist[];
  /** Makes every change command refuse with `message`, and accepts changes again when given none. */
  refuseChanges(message: string | undefined): void;
  /** Makes every load refuse with `message`, and answers loads again when given none. */
  refuseLoad(message: string | undefined): void;
  /** Drops a list the mounted hook still knows of, as a deletion made in another window would. */
  forgetList(watchlistId: string): void;
}

/**
 * The host every case runs against: one account's saved lists from `start`, the six commands answered over
 * them, and the refusals a case asks for. A refusal rejects with a plain string, as the Rust commands do.
 */
function inMemoryWatchlists(start: readonly Watchlist[] = START_LISTS): InMemoryWatchlists {
  let saved: Watchlist[] = [...start];
  let nextId = 3;
  let changeRefusal: string | undefined;
  let loadRefusal: string | undefined;

  /** Refuses a change with the message the case set. */
  const refuse = (): void => {
    if (changeRefusal !== undefined) {
      throw changeRefusal;
    }
  };

  /** The list saved under the id the command names; a list the account no longer has refuses. */
  const listNamed = (payload: Record<string, unknown>): Watchlist => {
    const watchlistId = textOf(payload, 'watchlistId');
    const target = saved.find((list) => list.watchlistId === watchlistId);
    if (target === undefined) {
      throw `no saved list is named ${watchlistId}`;
    }
    return target;
  };

  /** The lists with one list replaced by `change`, every other list left alone. */
  const mapList = (target: Watchlist, change: (list: Watchlist) => Watchlist): void => {
    saved = saved.map((list) => (list === target ? change(list) : list));
  };

  const host = createTauriHost({
    load_watchlists: () => {
      if (loadRefusal !== undefined) {
        throw loadRefusal;
      }
      return saved.map((list) => ({ ...list }));
    },
    create_watchlist: (payload) => {
      refuse();
      const created = listOf(`list-${nextId++}`, textOf(payload, 'name'), true, rowsOf(payload));
      saved = [...saved.map(hidden), created];
      return created;
    },
    rename_watchlist: (payload) => {
      refuse();
      const target = listNamed(payload);
      const name = textOf(payload, 'name');
      mapList(target, (list) => ({ ...list, name }));
      return null;
    },
    activate_watchlist: (payload) => {
      refuse();
      const target = listNamed(payload);
      saved = saved.map((list) => ({ ...list, isActive: list === target }));
      return null;
    },
    delete_watchlist: (payload) => {
      refuse();
      const target = listNamed(payload);
      saved = saved.filter((list) => list !== target);
      return null;
    },
    save_watchlist_entries: (payload) => {
      refuse();
      const target = listNamed(payload);
      const entries = rowsOf(payload);
      mapList(target, (list) => ({ ...list, entries }));
      return null;
    },
  });

  return {
    host,
    lists: () => saved,
    refuseChanges: (message) => {
      changeRefusal = message;
    },
    refuseLoad: (message) => {
      loadRefusal = message;
    },
    forgetList: (watchlistId) => {
      saved = saved.filter((list) => list.watchlistId !== watchlistId);
    },
  };
}

/** The error notices the hook reports through, drawn so a case reads the alert it shows. */
function Notices({ children }: { children: ReactNode }) {
  return (
    <ErrorNotificationsProvider>
      <ErrorNotifications />
      {children}
    </ErrorNotificationsProvider>
  );
}

/** Mounts the hook of the account inside the notices it reports through. */
function renderWatchlists() {
  return renderHook(() => useWatchlists(ACCOUNT_KEY), { wrapper: Notices });
}

/** Lets every queued command, answer and render travel, inside the act the hook's readers expect. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The rows of every save the host received, in the order they were sent. */
function savedRows(): unknown[] {
  return watchlists.host.calls
    .filter((call) => call.command === 'save_watchlist_entries')
    .map((call) => call.payload.entries);
}

/** One change the hook offers, the command it sends and the lists the account is left with. */
interface ActionCase {
  readonly name: string;
  /** Makes the one change of the case on the view the hook answered with. */
  readonly run: (view: WatchlistsView) => void;
  /** The one command the change sends, with exactly its payload. */
  readonly call: TauriCall;
  /** The lists the account holds once the change settled, in list order. */
  readonly lists: readonly Watchlist[];
  /** The lists the account starts with; the lists every case shares when the case names none. */
  readonly start?: readonly Watchlist[];
}

/** Every change the hook offers, one case each. */
const ACTION_CASES: readonly ActionCase[] = [
  {
    name: 'createList appends a list holding the rows it was given and makes it the active one',
    run: (view) => view.createList('Indices', [MSFT]),
    call: {
      command: 'create_watchlist',
      payload: { accountKey: ACCOUNT_KEY, name: 'Indices', entries: [MSFT] },
    },
    lists: [hidden(MAJORS), TECH, listOf('list-3', 'Indices', true, [MSFT])],
  },
  {
    name: 'renameList renames a saved list',
    run: (view) => view.renameList('list-2', 'Indices'),
    call: {
      command: 'rename_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2', name: 'Indices' },
    },
    lists: [MAJORS, listOf('list-2', 'Indices', false, [AAPL])],
  },
  {
    name: 'activateList makes another saved list the active one',
    run: (view) => view.activateList('list-2'),
    call: {
      command: 'activate_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2' },
    },
    lists: [hidden(MAJORS), listOf('list-2', 'Tech', true, [AAPL])],
  },
  {
    name: 'deleteList drops a saved list',
    run: (view) => view.deleteList('list-2'),
    call: {
      command: 'delete_watchlist',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2' },
    },
    lists: [MAJORS],
  },
  {
    name: 'clearList saves a list of no rows',
    run: (view) => view.clearList('list-1'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-1', entries: [] },
    },
    lists: [listOf('list-1', 'Majors', true), TECH],
  },
  {
    name: 'addSymbol saves the symbol appended after the rows the list holds',
    run: (view) => view.addSymbol('list-2', 'MSFT'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2', entries: [AAPL, MSFT] },
    },
    lists: [MAJORS, listOf('list-2', 'Tech', false, [AAPL, MSFT])],
  },
  {
    name: 'removeSymbol saves the rows the list holds without the symbol',
    run: (view) => view.removeSymbol('list-2', 'AAPL'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2', entries: [] },
    },
    lists: [MAJORS, listOf('list-2', 'Tech', false)],
  },
  {
    name: 'addSection saves the section appended after the rows the list holds',
    run: (view) => view.addSection('list-3', 'Minors'),
    call: {
      command: 'save_watchlist_entries',
      payload: {
        accountKey: ACCOUNT_KEY,
        watchlistId: 'list-3',
        entries: [MAJORS_SECTION, EURUSD, sectionOf('Minors')],
      },
    },
    lists: [listOf('list-3', 'Sectioned', true, [MAJORS_SECTION, EURUSD, sectionOf('Minors')])],
    start: SECTION_START,
  },
  {
    name: 'renameSection saves the section under its new title',
    run: (view) => view.renameSection('list-3', 'Majors', 'Minors'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-3', entries: [sectionOf('Minors'), EURUSD] },
    },
    lists: [listOf('list-3', 'Sectioned', true, [sectionOf('Minors'), EURUSD])],
    start: SECTION_START,
  },
  {
    name: 'removeSection saves the rows the list holds without the section heading',
    run: (view) => view.removeSection('list-3', 'Majors'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-3', entries: [EURUSD] },
    },
    lists: [listOf('list-3', 'Sectioned', true, [EURUSD])],
    start: SECTION_START,
  },
  {
    name: 'foldSection saves the section folded',
    run: (view) => view.foldSection('list-3', 'Majors', true),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-3', entries: [sectionOf('Majors', true), EURUSD] },
    },
    lists: [listOf('list-3', 'Sectioned', true, [sectionOf('Majors', true), EURUSD])],
    start: SECTION_START,
  },
  {
    name: 'moveEntry saves the moved symbol on the edge of the target row',
    run: (view) => view.moveEntry('list-3', 'symbol:EURUSD', 'section:Majors', 'before'),
    call: {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-3', entries: [EURUSD, MAJORS_SECTION] },
    },
    lists: [listOf('list-3', 'Sectioned', true, [EURUSD, MAJORS_SECTION])],
    start: SECTION_START,
  },
];

let watchlists: InMemoryWatchlists;

/** Replaces the case's backend with one whose account starts from `lists`. */
function startAccountWith(lists: readonly Watchlist[]): void {
  watchlists.host.restore();
  watchlists = inMemoryWatchlists(lists);
}

beforeEach(() => {
  watchlists = inMemoryWatchlists();
});

afterEach(() => {
  cleanup();
  watchlists.host.restore();
  vi.restoreAllMocks();
});

test('the lists the account saved are loaded and shown', async () => {
  const { result } = renderWatchlists();
  await settle();

  expect(result.current.lists).toEqual(START_LISTS);
  expect(result.current.loadError).toBeUndefined();
  expect(watchlists.host.calls).toEqual([LOAD_CALL]);
});

for (const actionCase of ACTION_CASES) {
  test(actionCase.name, async () => {
    if (actionCase.start !== undefined) {
      startAccountWith(actionCase.start);
    }
    const { result } = renderWatchlists();
    await settle();

    act(() => {
      actionCase.run(result.current);
    });
    await settle();

    expect(watchlists.host.calls).toEqual([LOAD_CALL, LOAD_CALL, actionCase.call, LOAD_CALL]);
    expect(result.current.lists).toEqual(actionCase.lists);
  });
}

test('createList of no rows creates a list that holds none', async () => {
  const { result } = renderWatchlists();
  await settle();

  act(() => {
    result.current.createList('Indices');
  });
  await settle();

  expect(watchlists.host.calls).toEqual([
    LOAD_CALL,
    LOAD_CALL,
    {
      command: 'create_watchlist',
      payload: { accountKey: ACCOUNT_KEY, name: 'Indices', entries: [] },
    },
    LOAD_CALL,
  ]);
  expect(result.current.lists?.[2]?.entries).toEqual([]);
});

test('two symbols added in one turn are both kept', async () => {
  const { result } = renderWatchlists();
  await settle();

  act(() => {
    result.current.addSymbol('list-1', 'USDJPY');
    result.current.addSymbol('list-1', 'USDCHF');
  });
  await settle();

  expect(savedRows()).toEqual([
    [EURUSD, USDJPY],
    [EURUSD, USDJPY, USDCHF],
  ]);
  expect(result.current.lists?.[0]?.entries).toEqual([EURUSD, USDJPY, USDCHF]);
});

test('a symbol the list holds already saves nothing', async () => {
  const { result } = renderWatchlists();
  await settle();

  act(() => {
    result.current.addSymbol('list-1', 'EURUSD');
  });
  await settle();

  expect(savedRows()).toEqual([]);
  expect(result.current.lists).toEqual(START_LISTS);
});

test('clearing a list that holds no rows saves nothing', async () => {
  const emptyList = listOf('list-1', 'Majors', true);
  startAccountWith([emptyList]);
  const { result } = renderWatchlists();
  await settle();

  act(() => {
    result.current.clearList('list-1');
  });
  await settle();

  expect(savedRows()).toEqual([]);
  expect(result.current.lists).toEqual([emptyList]);
});

test('a change to a list the account no longer has tells the user it is gone', async () => {
  const { result } = renderWatchlists();
  await settle();
  watchlists.forgetList('list-2');

  act(() => {
    result.current.addSymbol('list-2', 'MSFT');
  });
  await settle();

  expect(screen.getByRole('alert').textContent ?? '').toContain('This watchlist is no longer saved');
  expect(savedRows()).toEqual([]);
  expect(result.current.lists).toEqual([MAJORS]);
});

test('a reload takes its turn after the change queued before it', async () => {
  const { result } = renderWatchlists();
  await settle();

  act(() => {
    result.current.addSymbol('list-2', 'MSFT');
    result.current.reload();
  });
  await settle();

  expect(watchlists.host.calls).toEqual([
    LOAD_CALL,
    LOAD_CALL,
    {
      command: 'save_watchlist_entries',
      payload: { accountKey: ACCOUNT_KEY, watchlistId: 'list-2', entries: [AAPL, MSFT] },
    },
    LOAD_CALL,
    LOAD_CALL,
  ]);
  expect(result.current.lists?.[1]?.entries).toEqual([AAPL, MSFT]);
});

test('a refused change shows its message and the change after it still runs', async () => {
  const { result } = renderWatchlists();
  await settle();
  watchlists.refuseChanges('That name is already taken.');

  act(() => {
    result.current.renameList('list-2', 'Majors');
  });
  await settle();

  expect(screen.getByRole('alert').textContent ?? '').toContain('That name is already taken.');
  expect(result.current.lists).toEqual(START_LISTS);

  watchlists.refuseChanges(undefined);
  act(() => {
    result.current.renameList('list-2', 'Indices');
  });
  await settle();

  expect(result.current.lists?.[1]?.name).toBe('Indices');
});

test('a failed load shows its error and the next good load clears it', async () => {
  watchlists.refuseLoad('The saved watchlists could not be read.');
  const { result } = renderWatchlists();
  await settle();

  expect(result.current.loadError).toBe('The saved watchlists could not be read.');
  expect(result.current.lists).toBeUndefined();

  watchlists.refuseLoad(undefined);
  act(() => {
    result.current.reload();
  });
  await settle();

  expect(result.current.loadError).toBeUndefined();
  expect(result.current.lists).toEqual(START_LISTS);
});

test('a change queued before the unmount still saves and sets nothing afterwards', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { result, unmount } = renderWatchlists();
  await settle();

  act(() => {
    result.current.addSymbol('list-2', 'USDJPY');
    result.current.addSymbol('list-2', 'USDCHF');
    unmount();
  });
  await settle();

  expect(savedRows()).toEqual([
    [AAPL, USDJPY],
    [AAPL, USDJPY, USDCHF],
  ]);
  expect(watchlists.lists()[1]?.entries).toEqual([AAPL, USDJPY, USDCHF]);
  expect(errors).not.toHaveBeenCalled();
});

test('every change the hook answers with keeps one identity', async () => {
  const { result } = renderWatchlists();
  await settle();
  const first = result.current;

  act(() => {
    result.current.reload();
  });
  await settle();

  expect(result.current.lists).not.toBe(first.lists);
  expect(result.current.reload).toBe(first.reload);
  expect(result.current.createList).toBe(first.createList);
  expect(result.current.renameList).toBe(first.renameList);
  expect(result.current.activateList).toBe(first.activateList);
  expect(result.current.deleteList).toBe(first.deleteList);
  expect(result.current.clearList).toBe(first.clearList);
  expect(result.current.addSymbol).toBe(first.addSymbol);
  expect(result.current.removeSymbol).toBe(first.removeSymbol);
});
