// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  createChartSelectionRecord,
  type ChartSelectionRecord,
  type SelectionStorage,
} from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import {
  lastChartSelectionKey,
  loadLastChartSelection,
  saveLastChartSelection,
  type LastChartSelection,
} from '../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  useLastChartSelectionEffects,
  type ChartSelectionWindow,
} from '../src/features/bridge/lastChartSelection/useLastChartSelectionEffects';
import type { AccountSnapshot, BridgeState, BridgeStatus } from '../src/shared/bridge/types';

/** The two halves of an account identity; the only fields the effect reads off the snapshot. */
type AccountIdentity = Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>;

/** The login the bridge reports for the connected account. */
const ACCOUNT_LOGIN = '50123456';

/** The broker server that account trades on. */
const BROKER_SERVER = 'Broker-Demo';

/** The identity those two halves make: the key the account's entry is stored under. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The window on screen unless a case names another one. */
const SHOWN: ChartSelectionWindow = { symbol: 'EURUSD', timeframe: 'M5' };

/** The storage text the effect leaves once it stored the window on screen under the account key. */
const STORED_SHOWN = '{"50123456@Broker-Demo":{"symbol":"EURUSD","timeframe":"M5"}}';

/** The snapshot the bridge published for that login and server. */
const ACCOUNT: AccountIdentity = { accountLogin: ACCOUNT_LOGIN, brokerServer: BROKER_SERVER };

/** The status of a connected bridge that names the same account as the snapshot. */
const CONNECTED: BridgeStatus = { state: 'connected', account: ACCOUNT_LOGIN, server: BROKER_SERVER };

afterEach(cleanup);

/** One access the chart record made to the browser storage. */
interface StorageAccess {
  readonly kind: 'read' | 'write';
  readonly key: string;
}

/** The browser storage behind the chart record, in memory so each case owns its entries and its log. */
interface MemoryStorage {
  readonly target: Pick<Storage, 'getItem' | 'setItem'>;
  /** Every access so far, oldest first. */
  readonly calls: StorageAccess[];
  /** Drops the accesses so far, so a case counts only what it watches. */
  forgetCalls(): void;
  /** The raw text the storage holds for the last chart selection key, or undefined when it holds none. */
  stored(): string | undefined;
}

/** The four arguments of one render of the effect under test. */
interface EffectsProps {
  readonly selection: ChartSelectionRecord;
  readonly shown: ChartSelectionWindow;
  readonly status: BridgeStatus;
  readonly account: AccountIdentity | undefined;
}

/** What a case hands the mounting helper: the props of the first render plus an entry already saved. */
type MountOptions = Partial<EffectsProps> & { readonly saved?: LastChartSelection | undefined };

interface EffectsRig {
  readonly memory: MemoryStorage;
  /** Records the symbol the user picked in this chart session for the connected account. */
  recordUserPick(symbol: string): void;
  /** Re-renders the hook with only the named props replaced. */
  rerender(next: Partial<EffectsProps>): void;
  unmount(): void;
}

/** One account identity the hook could be handed, named for the test title. */
interface AccountCase {
  readonly name: string;
  readonly account: AccountIdentity | undefined;
}

/** One status the bridge could publish, named for the test title. */
interface StatusCase {
  readonly name: string;
  readonly status: BridgeStatus;
}

/** One window on screen, named for the test title. */
interface WindowCase {
  readonly name: string;
  readonly shown: ChartSelectionWindow;
}

/** A browser storage that keeps its entries in memory and logs every read and write. */
function createMemoryStorage(): MemoryStorage {
  const entries = new Map<string, string>();
  const calls: StorageAccess[] = [];
  return {
    target: {
      getItem: (key) => {
        calls.push({ kind: 'read', key });
        return entries.get(key) ?? null;
      },
      setItem: (key, value) => {
        calls.push({ kind: 'write', key });
        entries.set(key, value);
      },
    },
    calls,
    forgetCalls: () => {
      calls.length = 0;
    },
    stored: () => entries.get(lastChartSelectionKey),
  };
}

/** The real persistence of the browser's entries, pointed at the memory storage of one case. */
function selectionStorageOf(memory: MemoryStorage): SelectionStorage {
  return {
    load: (accountKey) => loadLastChartSelection(accountKey, memory.target),
    save: (accountKey, chartSelection) => saveLastChartSelection(accountKey, chartSelection, memory.target),
  };
}

/** The props of one render: the committed props with only the named ones replaced. */
function withOverrides(base: EffectsProps, overrides: Partial<EffectsProps>): EffectsProps {
  return {
    selection: overrides.selection ?? base.selection,
    shown: overrides.shown ?? base.shown,
    status: overrides.status ?? base.status,
    account: 'account' in overrides ? overrides.account : base.account,
  };
}

/** Mounts the effect on a chart record of its own, as the app does for one chart session. */
function mountEffects(options: MountOptions = {}): EffectsRig {
  const { saved, ...propOverrides } = options;
  const memory = createMemoryStorage();
  if (saved) {
    saveLastChartSelection(ACCOUNT_KEY, saved, memory.target);
    memory.forgetCalls();
  }
  const initial = withOverrides(
    {
      selection: createChartSelectionRecord(selectionStorageOf(memory)),
      shown: SHOWN,
      status: CONNECTED,
      account: ACCOUNT,
    },
    propOverrides,
  );
  let committed = initial;
  const hook = renderHook(
    (props: EffectsProps) => useLastChartSelectionEffects(props.selection, props.shown, props.status, props.account),
    { initialProps: initial },
  );
  return {
    memory,
    recordUserPick: (symbol) => {
      committed.selection.recordUserPick(ACCOUNT_KEY, symbol);
    },
    rerender: (next) => {
      committed = withOverrides(committed, next);
      act(() => {
        hook.rerender(committed);
      });
    },
    unmount: () => {
      act(() => {
        hook.unmount();
      });
    },
  };
}

/** How many times the chart record looked the stored entries up. */
function reads(rig: EffectsRig): number {
  return rig.memory.calls.filter((access) => access.kind === 'read').length;
}

/** How many times the chart record wrote the stored entries back. */
function writes(rig: EffectsRig): number {
  return rig.memory.calls.filter((access) => access.kind === 'write').length;
}

test('the window on screen is stored under the connected account when nothing is saved yet', () => {
  const rig = mountEffects();

  expect(rig.memory.stored()).toBe(STORED_SHOWN);
  // The effect looks the entry up first; the save itself reads the entries once more before rewriting them.
  expect(rig.memory.calls).toEqual([
    { kind: 'read', key: lastChartSelectionKey },
    { kind: 'read', key: lastChartSelectionKey },
    { kind: 'write', key: lastChartSelectionKey },
  ]);
});

test('a connected status that names no account still lets the window be stored for the snapshot', () => {
  const rig = mountEffects({ status: { state: 'connected' } });

  expect(writes(rig)).toBe(1);
  expect(rig.memory.stored()).toBe(STORED_SHOWN);
});

const OTHER_STATES: readonly BridgeState[] = ['disconnected', 'connecting', 'protocol_error'];

for (const state of OTHER_STATES) {
  test(`a bridge that is ${state} stores nothing`, () => {
    const rig = mountEffects({ status: { state } });

    expect(rig.memory.calls).toEqual([]);
    expect(rig.memory.stored()).toBeUndefined();
  });
}

const MISSING_ACCOUNTS: readonly AccountCase[] = [
  { name: 'no account snapshot at all', account: undefined },
  { name: 'a snapshot whose login is blank', account: { accountLogin: '   ', brokerServer: BROKER_SERVER } },
  { name: 'a snapshot whose server is blank', account: { accountLogin: ACCOUNT_LOGIN, brokerServer: '  ' } },
];

for (const missing of MISSING_ACCOUNTS) {
  test(`${missing.name} stores nothing under a half identity`, () => {
    const rig = mountEffects({ account: missing.account });

    expect(rig.memory.calls).toEqual([]);
    expect(rig.memory.stored()).toBeUndefined();
  });
}

const FOREIGN_STATUSES: readonly StatusCase[] = [
  { name: 'another login', status: { state: 'connected', account: '99999999', server: BROKER_SERVER } },
  { name: 'another server', status: { state: 'connected', account: ACCOUNT_LOGIN, server: 'Broker-Live' } },
];

for (const foreign of FOREIGN_STATUSES) {
  test(`a status that reports ${foreign.name} keeps the snapshot's window out of storage`, () => {
    const rig = mountEffects({ status: foreign.status });

    expect(rig.memory.calls).toEqual([]);
    expect(rig.memory.stored()).toBeUndefined();
  });
}

const PARTIAL_WINDOWS: readonly WindowCase[] = [
  { name: 'no symbol', shown: { timeframe: 'M5' } },
  { name: 'no timeframe', shown: { symbol: 'EURUSD' } },
  { name: 'an empty symbol', shown: { symbol: '', timeframe: 'M5' } },
  { name: 'an empty timeframe', shown: { symbol: 'EURUSD', timeframe: '' } },
];

for (const partial of PARTIAL_WINDOWS) {
  test(`a window with ${partial.name} is stored nowhere`, () => {
    const rig = mountEffects({ shown: partial.shown });

    expect(rig.memory.calls).toEqual([]);
    expect(rig.memory.stored()).toBeUndefined();
  });
}

test('a window still waiting for its snapshot leaves the saved selection of the account alone', () => {
  const rig = mountEffects({
    shown: { symbol: 'EURUSD', timeframe: 'M5', pending: true },
    saved: { symbol: 'GBPUSD', timeframe: 'M15' },
  });

  expect(rig.memory.calls).toEqual([]);
  expect(rig.memory.stored()).toBe('{"50123456@Broker-Demo":{"symbol":"GBPUSD","timeframe":"M15"}}');
});

test('a window whose pick or restore is no longer pending is stored', () => {
  const rig = mountEffects({ shown: { symbol: 'EURUSD', timeframe: 'M5', pending: false } });

  expect(writes(rig)).toBe(1);
  expect(rig.memory.stored()).toBe(STORED_SHOWN);
});

/** One saved selection the window on screen can meet, and the pick the user made in this session. */
interface SavedCase {
  readonly name: string;
  /** The window the storage holds before the effect runs, if any. */
  readonly saved: LastChartSelection | undefined;
  /** The symbol the user picked in this session, if any. */
  readonly picked: string | undefined;
  /** Whether the effect replaces the saved window with the one on screen. */
  readonly stores: boolean;
}

const SAVED_CASES: readonly SavedCase[] = [
  { name: 'nothing is saved yet', saved: undefined, picked: undefined, stores: true },
  {
    name: 'nothing is saved and the user picked the shown symbol',
    saved: undefined,
    picked: 'EURUSD',
    stores: true,
  },
  {
    name: 'the saved window is another symbol and nothing was picked',
    saved: { symbol: 'GBPUSD', timeframe: 'M15' },
    picked: undefined,
    stores: false,
  },
  {
    name: 'the saved window is another timeframe and nothing was picked',
    saved: { symbol: 'EURUSD', timeframe: 'M15' },
    picked: undefined,
    stores: false,
  },
  {
    name: 'the saved window is the one on screen and nothing was picked',
    saved: { symbol: 'EURUSD', timeframe: 'M5' },
    picked: undefined,
    stores: true,
  },
  {
    name: 'the saved window is another symbol and the user picked the shown one',
    saved: { symbol: 'GBPUSD', timeframe: 'M15' },
    picked: 'EURUSD',
    stores: true,
  },
  {
    name: 'the saved window is another symbol and the user picked a third one',
    saved: { symbol: 'GBPUSD', timeframe: 'M15' },
    picked: 'USDJPY',
    stores: false,
  },
];

for (const savedCase of SAVED_CASES) {
  test(`the window on screen is ${savedCase.stores ? 'stored' : 'left out'} when ${savedCase.name}`, () => {
    const rig = mountEffects({ saved: savedCase.saved, shown: { ...SHOWN, pending: true } });
    if (savedCase.picked !== undefined) {
      rig.recordUserPick(savedCase.picked);
    }

    rig.rerender({ shown: SHOWN });

    // Storing reads the entries a second time inside the save; leaving them out stops after the lookup.
    expect(reads(rig)).toBe(savedCase.stores ? 2 : 1);
    expect(writes(rig)).toBe(savedCase.stores ? 1 : 0);
    expect(loadLastChartSelection(ACCOUNT_KEY, rig.memory.target)).toStrictEqual(
      savedCase.stores ? { symbol: 'EURUSD', timeframe: 'M5' } : savedCase.saved,
    );
  });
}

/** One input the effect watches, with the render before it changes and the render that stores. */
interface DepCase {
  readonly name: string;
  /** The props of the first render: one of them keeps the effect from storing the window. */
  readonly before: Partial<EffectsProps>;
  /** The props after that one input changed, which let the effect store the window on screen. */
  readonly after: Partial<EffectsProps>;
}

const DEP_CASES: readonly DepCase[] = [
  {
    name: 'the bridge connects',
    before: { status: { state: 'connecting' } },
    after: { status: { state: 'connected' } },
  },
  { name: 'the account login arrives', before: { account: undefined }, after: { account: ACCOUNT } },
  {
    name: 'the account server arrives',
    before: { account: { accountLogin: ACCOUNT_LOGIN, brokerServer: ' ' } },
    after: { account: ACCOUNT },
  },
  {
    name: 'the status starts naming the same login',
    before: { status: { state: 'connected', account: '99999999', server: BROKER_SERVER } },
    after: { status: CONNECTED },
  },
  {
    name: 'the status starts naming the same server',
    before: { status: { state: 'connected', account: ACCOUNT_LOGIN, server: 'Broker-Live' } },
    after: { status: CONNECTED },
  },
  { name: 'the symbol arrives', before: { shown: { timeframe: 'M5' } }, after: { shown: SHOWN } },
  { name: 'the timeframe arrives', before: { shown: { symbol: 'EURUSD' } }, after: { shown: SHOWN } },
  { name: 'the pending pick finishes', before: { shown: { ...SHOWN, pending: true } }, after: { shown: SHOWN } },
];

for (const depCase of DEP_CASES) {
  test(`the effect stores the window once ${depCase.name}`, () => {
    const rig = mountEffects(depCase.before);
    expect(writes(rig)).toBe(0);

    rig.rerender(depCase.after);

    expect(writes(rig)).toBe(1);
    expect(rig.memory.stored()).toBe(STORED_SHOWN);
  });
}

test('the effect stores the window again when the chart record is replaced', () => {
  const rig = mountEffects();
  expect(writes(rig)).toBe(1);

  rig.rerender({ selection: createChartSelectionRecord(selectionStorageOf(rig.memory)) });

  expect(writes(rig)).toBe(2);
  expect(rig.memory.stored()).toBe(STORED_SHOWN);
});

test('a render that changes no input leaves the storage alone, and unmounting stores nothing', () => {
  const rig = mountEffects();
  expect(reads(rig)).toBe(2);
  expect(writes(rig)).toBe(1);

  rig.rerender({});
  expect(reads(rig)).toBe(2);
  expect(writes(rig)).toBe(1);

  rig.unmount();
  expect(reads(rig)).toBe(2);
  expect(writes(rig)).toBe(1);
  expect(rig.memory.stored()).toBe(STORED_SHOWN);
});
