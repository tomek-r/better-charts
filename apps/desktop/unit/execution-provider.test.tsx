// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import {
  useExecutionActions,
  useExecutionDispatchEnabled,
  useExecutionPortfolio,
  useExecutionRuntime,
  useExecutionStoreReader,
  type ExecutionProviderActions,
} from '../src/features/execution/ExecutionProvider';
import { setOneClickTrading } from '../src/features/execution/oneClickTrading';
import type { ExecutionCommandState, ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type { ExecutionQueueView, OpenPosition } from '../src/shared/bridge/types';
import { ErrorNotifications } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { executionScopesOf } from './helpers/executionScopes';
import { createTicketTree } from './helpers/ticketTree';
import {
  closePositionCall,
  executionAccountOf,
  flushCommand,
  portfolioOnExecutionAccount,
} from './helpers/executionFixtures';
import { positionOf } from './helpers/tradingData';

const ACCOUNT = executionAccountOf({
  balance: '12000.00',
  equity: '12050.00',
  margin: '100.00',
  freeMargin: '11950.00',
  marginLevel: '12050.00',
});

const REFUSED_CLOSE_TEXT = 'Broker refused the close.';
const QUEUE_BUSY_TEXT = 'The execution queue is busy; try again once it is idle.';
const ONE_CLICK_HINT = 'Enable one-click trading in Trading settings to skip this confirmation.';
const REVERSE_HINT =
  'The current position closes first and the opposite side opens at market once the close is confirmed.';

function openPosition(
  fields: Pick<OpenPosition, 'positionId' | 'ticket' | 'symbol' | 'side' | 'volume'>,
): OpenPosition {
  return positionOf({
    ...fields,
    priceOpen: '1.08000',
    priceCurrent: '1.08500',
    profit: '10.00',
    volumeMin: undefined,
    volumeStep: undefined,
  });
}

const EURUSD_BUY = openPosition({
  positionId: '1001',
  ticket: '77',
  symbol: 'EURUSD',
  side: 'buy',
  volume: '0.50',
});
const GBPUSD_SELL = openPosition({
  positionId: '2002',
  ticket: '88',
  symbol: 'GBPUSD',
  side: 'sell',
  volume: '0.25',
});
const USDJPY_TICKET_ONLY = openPosition({
  positionId: '',
  ticket: '99',
  symbol: 'USDJPY',
  side: 'buy',
  volume: '1.00',
});

const REQUIRED_CONTEXT_CASES: readonly { name: string; hook: () => unknown; message: string }[] = [
  {
    name: 'useExecutionStoreReader',
    hook: useExecutionStoreReader,
    message: 'Execution state must be read inside ExecutionProvider.',
  },
  {
    name: 'useExecutionRuntime',
    hook: useExecutionRuntime,
    message: 'Execution hooks must be used inside ExecutionProvider.',
  },
  {
    name: 'useExecutionActions',
    hook: useExecutionActions,
    message: 'Execution actions must be used inside ExecutionProvider.',
  },
  {
    name: 'useExecutionDispatchEnabled',
    hook: useExecutionDispatchEnabled,
    message: 'Execution dispatch state must be used inside ExecutionProvider.',
  },
  {
    name: 'useExecutionPortfolio',
    hook: useExecutionPortfolio,
    message: 'Portfolio execution actions must be used inside ExecutionProvider.',
  },
];

const ACTION_NAMES = [
  'confirmPositionClose',
  'confirmPositionReverse',
  'requestCancelOrder',
  'requestClosePosition',
  'requestModifyDraft',
  'runCloseCancel',
  'setExecutionQueue',
] as const;

const RUNTIME_KEYS = [
  'closeCancelStatus',
  'closingTarget',
  'confirmPositionClose',
  'confirmPositionReverse',
  'executionQueue',
  'requestCancelOrder',
  'requestClosePosition',
  'requestModifyDraft',
  'runCloseCancel',
  'setExecutionQueue',
] as const;

const PORTFOLIO_KEYS = [
  'closeCancelStatus',
  'closingTarget',
  'confirmPositionClose',
  'confirmPositionReverse',
  'requestClosePosition',
] as const;

const PORTFOLIO_ACTION_NAMES = ['confirmPositionClose', 'confirmPositionReverse', 'requestClosePosition'] as const;

const DISPATCH_CASES: readonly { name: string; queue: ExecutionQueueView | undefined; expected: boolean }[] = [
  { name: 'before a queue arrives', queue: undefined, expected: false },
  { name: 'with dispatch disabled', queue: { pending: 0, inFlight: null, dispatchEnabled: false }, expected: false },
  { name: 'with dispatch enabled', queue: { pending: 0, inFlight: null, dispatchEnabled: true }, expected: true },
];

interface CloseConfirmCase {
  readonly name: string;
  readonly positions: readonly OpenPosition[];
  readonly positionId: string;
  readonly volume: string | undefined;
  readonly dialogTitle: string;
  readonly confirmLabel: string;
  readonly summary: string;
  readonly sentPositionId: string;
  readonly sentVolume: string | null;
}

const CLOSE_CONFIRM_CASES: readonly CloseConfirmCase[] = [
  {
    name: 'a whole close of a listed position',
    positions: [EURUSD_BUY],
    positionId: '1001',
    volume: undefined,
    dialogTitle: 'Close position',
    confirmLabel: 'Close position',
    summary: 'EURUSD BUY, 0.5 units',
    sentPositionId: '1001',
    sentVolume: null,
  },
  {
    name: 'a partial close with an explicit volume',
    positions: [EURUSD_BUY],
    positionId: '1001',
    volume: '0.25',
    dialogTitle: 'Close part of position',
    confirmLabel: 'Close 0.25 units',
    summary: 'EURUSD BUY, 0.25 units',
    sentPositionId: '1001',
    sentVolume: '0.25',
  },
  {
    name: 'the second of two listed positions',
    positions: [EURUSD_BUY, GBPUSD_SELL],
    positionId: '2002',
    volume: undefined,
    dialogTitle: 'Close position',
    confirmLabel: 'Close position',
    summary: 'GBPUSD SELL, 0.25 units',
    sentPositionId: '2002',
    sentVolume: null,
  },
  {
    name: 'a position the portfolio lists by ticket only',
    positions: [USDJPY_TICKET_ONLY],
    positionId: '99',
    volume: undefined,
    dialogTitle: 'Close position',
    confirmLabel: 'Close position',
    summary: 'USDJPY BUY, 1 units',
    sentPositionId: '99',
    sentVolume: null,
  },
];

const UNLISTED_CLOSE_CASES: readonly {
  readonly name: string;
  readonly positions: readonly OpenPosition[] | undefined;
  readonly positionId: string;
}[] = [
  { name: 'before any portfolio arrives', positions: undefined, positionId: '1001' },
  { name: 'for an id no position owns', positions: [EURUSD_BUY], positionId: '9999' },
  { name: 'for a ticket when the position id is set', positions: [EURUSD_BUY], positionId: '77' },
];

const CLOSE_SOURCE_CASES: readonly {
  readonly name: string;
  readonly oneClick: boolean;
  readonly positions: readonly OpenPosition[];
  readonly positionId: string;
  readonly confirmsInDialog: boolean;
}[] = [
  {
    name: 'one-click trading',
    oneClick: true,
    positions: [EURUSD_BUY],
    positionId: '1001',
    confirmsInDialog: false,
  },
  {
    name: 'the unlisted-position fallback',
    oneClick: false,
    positions: [],
    positionId: '1001',
    confirmsInDialog: false,
  },
  {
    name: 'the confirmation dialog',
    oneClick: false,
    positions: [EURUSD_BUY],
    positionId: '1001',
    confirmsInDialog: true,
  },
];

let host: TauriHost;
let originalMatchMedia: unknown;

beforeEach(() => {
  host = createTauriHost();
  setOneClickTrading(false);
  originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: () => ({ matches: true }),
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  setOneClickTrading(false);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

interface ExecutionSurfaceValue {
  readonly reader: () => ExecutionStoreState;
  readonly runtime: ExecutionCommandState & ExecutionProviderActions;
  readonly actions: ExecutionProviderActions;
  readonly dispatchEnabled: boolean;
  readonly portfolio: ReturnType<typeof useExecutionPortfolio>;
}

function useExecutionSurface(): ExecutionSurfaceValue {
  return {
    reader: useExecutionStoreReader(),
    runtime: useExecutionRuntime(),
    actions: useExecutionActions(),
    dispatchEnabled: useExecutionDispatchEnabled(),
    portfolio: useExecutionPortfolio(),
  };
}

function renderExecutionSurface() {
  const { workspace, session } = createTicketTree();
  const surface = renderHook(useExecutionSurface, {
    wrapper: executionScopesOf(workspace, session, <ErrorNotifications />),
  });
  return { surface, stores: session.stores };
}

/** Asks the surface to reverse the listed position, then lets the command settle. */
async function reverseListedPosition(surface: ReturnType<typeof renderExecutionSurface>['surface']): Promise<void> {
  act(() => {
    surface.result.current.actions.confirmPositionReverse('1001');
  });
  await flushCommand();
}

/** With one-click trading on, a reverse opens no dialog and sends no command. */
async function reverseWithOneClickOn(surface: ReturnType<typeof renderExecutionSurface>['surface']): Promise<void> {
  setOneClickTrading(true);
  await reverseListedPosition(surface);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(host.calls).toStrictEqual([]);
}

function seedAccount(stores: BridgeSessionStores): void {
  stores.account.setState({ account: ACCOUNT });
}

function seedPositions(stores: BridgeSessionStores, positions: readonly OpenPosition[]): void {
  stores.portfolio.setState({ portfolio: portfolioOnExecutionAccount(positions) });
}

function refuseClose(): never {
  throw new Error(REFUSED_CLOSE_TEXT);
}

function closeGate(): { readonly promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function errorThrownBy(hook: () => unknown): unknown {
  let thrown: unknown;
  renderHook(() => {
    try {
      hook();
    } catch (error) {
      thrown = error;
    }
  });
  return thrown;
}

for (const entry of REQUIRED_CONTEXT_CASES) {
  test(`${entry.name} explains that it needs the execution provider`, () => {
    const thrown = errorThrownBy(entry.hook);
    if (!(thrown instanceof Error)) {
      throw new Error(`${entry.name} did not throw an Error; got ${String(thrown)}`);
    }
    expect(thrown.message).toBe(entry.message);
  });
}

test('the execution surface starts empty and exposes every action', () => {
  const { surface } = renderExecutionSurface();
  const current = surface.result.current;

  expect(current.reader()).toStrictEqual({
    executionQueue: undefined,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
  expect(current.dispatchEnabled).toBe(false);
  expect(Object.keys(current.runtime).sort()).toStrictEqual([...RUNTIME_KEYS]);
  expect(Object.keys(current.actions).sort()).toStrictEqual([...ACTION_NAMES]);
  expect(Object.keys(current.portfolio).sort()).toStrictEqual([...PORTFOLIO_KEYS]);
  expect(screen.queryByRole('alert')).toBeNull();

  for (const actionName of ACTION_NAMES) {
    expect(current.runtime[actionName], actionName).toBe(current.actions[actionName]);
  }
  for (const actionName of PORTFOLIO_ACTION_NAMES) {
    expect(current.portfolio[actionName], actionName).toBe(current.actions[actionName]);
  }
});

test('the execution queue reaches the lazy reader, the runtime and the dispatch gate', () => {
  const { surface } = renderExecutionSurface();
  const firstActions = surface.result.current.actions;
  const queue: ExecutionQueueView = { pending: 4, inFlight: 'cmd-7', dispatchEnabled: true };

  act(() => {
    surface.result.current.actions.setExecutionQueue(queue);
  });

  expect(surface.result.current.reader()).toStrictEqual({
    executionQueue: queue,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
  expect(surface.result.current.runtime.executionQueue).toBe(queue);
  expect(surface.result.current.dispatchEnabled).toBe(true);
  expect(surface.result.current.actions).toBe(firstActions);
});

test('the dispatch gate is true only for an explicitly enabled queue', () => {
  const { surface } = renderExecutionSurface();

  for (const entry of DISPATCH_CASES) {
    act(() => {
      surface.result.current.actions.setExecutionQueue(entry.queue);
    });
    expect(surface.result.current.dispatchEnabled, entry.name).toBe(entry.expected);
    expect(surface.result.current.reader().executionQueue, entry.name).toBe(entry.queue);
  }
});

test('a close in flight records its target and clears it with the outcome', async () => {
  const { surface, stores } = renderExecutionSurface();
  seedAccount(stores);
  const pending = closeGate();
  host.replies.close_position = () => pending.promise;
  let running: Promise<void> = Promise.resolve();

  act(() => {
    running = surface.result.current.runtime.requestClosePosition('portfolio', '1001');
  });

  expect(surface.result.current.runtime.closingTarget).toBe('Close:position:1001');
  expect(surface.result.current.portfolio.closingTarget).toBe('Close:position:1001');
  expect(surface.result.current.reader().closingTarget).toBe('Close:position:1001');

  await act(async () => {
    pending.open();
    await running;
  });

  expect(surface.result.current.runtime.closingTarget).toBeUndefined();
  expect(surface.result.current.portfolio.closingTarget).toBeUndefined();
  expect(surface.result.current.runtime.closeCancelStatus).toBeUndefined();
  expect(surface.result.current.portfolio.closeCancelStatus).toBeUndefined();
});

test('a failed close reports its portfolio status as an error notification', async () => {
  const { surface, stores } = renderExecutionSurface();
  seedAccount(stores);
  host.replies.close_position = refuseClose;

  await act(async () => {
    await surface.result.current.runtime.requestClosePosition('portfolio', '1001');
  });

  const expectedStatus = { kind: 'error', text: REFUSED_CLOSE_TEXT, source: 'portfolio' };
  expect(surface.result.current.runtime.closeCancelStatus).toStrictEqual(expectedStatus);
  expect(surface.result.current.portfolio.closeCancelStatus).toStrictEqual(expectedStatus);
  expect(surface.result.current.reader().closingTarget).toBeUndefined();
  expect(screen.getByRole('alert').textContent).toBe(REFUSED_CLOSE_TEXT);
});

for (const closeCase of CLOSE_CONFIRM_CASES) {
  test(`the confirmation dialog closes ${closeCase.name} exactly as shown`, async () => {
    const { surface, stores } = renderExecutionSurface();
    seedAccount(stores);
    seedPositions(stores, closeCase.positions);
    host.replies.close_position = () => undefined;

    act(() => {
      surface.result.current.actions.confirmPositionClose(closeCase.positionId, closeCase.volume);
    });

    expect(screen.getByRole('heading', { name: closeCase.dialogTitle })).toBeTruthy();
    expect(screen.getByText(closeCase.summary)).toBeTruthy();
    expect(screen.getByText(ONE_CLICK_HINT)).toBeTruthy();
    expect(host.calls).toStrictEqual([]);

    fireEvent.click(screen.getByRole('button', { name: closeCase.confirmLabel }));
    await flushCommand();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(host.calls).toStrictEqual([closePositionCall(ACCOUNT, closeCase.sentPositionId, closeCase.sentVolume)]);
    expect(surface.result.current.reader()).toStrictEqual({
      executionQueue: undefined,
      closingTarget: undefined,
      closeCancelStatus: undefined,
    });
  });
}

for (const entry of UNLISTED_CLOSE_CASES) {
  test(`a close for a position the portfolio does not name is sent at once ${entry.name}`, async () => {
    const { surface, stores } = renderExecutionSurface();
    seedAccount(stores);
    if (entry.positions !== undefined) {
      seedPositions(stores, entry.positions);
    }
    host.replies.close_position = () => undefined;

    act(() => {
      surface.result.current.actions.confirmPositionClose(entry.positionId);
    });
    await flushCommand();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(host.calls).toStrictEqual([closePositionCall(ACCOUNT, entry.positionId, null)]);
  });
}

for (const entry of CLOSE_SOURCE_CASES) {
  test(`a failed close sent through ${entry.name} reports the portfolio source`, async () => {
    const { surface, stores } = renderExecutionSurface();
    seedAccount(stores);
    seedPositions(stores, entry.positions);
    setOneClickTrading(entry.oneClick);
    host.replies.close_position = refuseClose;

    act(() => {
      surface.result.current.actions.confirmPositionClose(entry.positionId);
    });
    if (entry.confirmsInDialog) {
      fireEvent.click(screen.getByRole('button', { name: 'Close position' }));
    }
    await flushCommand();

    expect(surface.result.current.runtime.closeCancelStatus).toStrictEqual({
      kind: 'error',
      text: REFUSED_CLOSE_TEXT,
      source: 'portfolio',
    });
  });
}

test('cancel closes the confirmation without sending a command', () => {
  const { surface, stores } = renderExecutionSurface();
  seedPositions(stores, [EURUSD_BUY]);

  act(() => {
    surface.result.current.actions.confirmPositionClose('1001');
  });
  expect(screen.getByRole('dialog')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(host.calls).toStrictEqual([]);
  expect(surface.result.current.reader()).toStrictEqual({
    executionQueue: undefined,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
});

test('one-click reverse sends the position at once through the reverse preflight', async () => {
  const { surface, stores } = renderExecutionSurface();
  seedPositions(stores, [EURUSD_BUY]);
  await reverseWithOneClickOn(surface);
  expect(surface.result.current.runtime.closeCancelStatus).toStrictEqual({
    kind: 'error',
    text: QUEUE_BUSY_TEXT,
    source: 'portfolio',
  });
});

test('a reverse ignores a position the portfolio does not list', async () => {
  const { surface } = renderExecutionSurface();
  await reverseWithOneClickOn(surface);
  expect(surface.result.current.runtime.closeCancelStatus).toBeUndefined();
});

test('reverse asks for confirmation when one-click trading is off and sends the reverse on confirm', async () => {
  const { surface, stores } = renderExecutionSurface();
  seedPositions(stores, [EURUSD_BUY]);

  act(() => {
    surface.result.current.actions.confirmPositionReverse('1001');
  });

  expect(screen.getByRole('heading', { name: 'Reverse position' })).toBeTruthy();
  expect(screen.getByText('EURUSD BUY to SELL, 0.5 units')).toBeTruthy();
  expect(screen.getByText(REVERSE_HINT)).toBeTruthy();
  expect(host.calls).toStrictEqual([]);
  expect(surface.result.current.runtime.closeCancelStatus).toBeUndefined();

  fireEvent.click(screen.getByRole('button', { name: 'Reverse position' }));
  await flushCommand();

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(surface.result.current.runtime.closeCancelStatus).toStrictEqual({
    kind: 'error',
    text: QUEUE_BUSY_TEXT,
    source: 'portfolio',
  });
});
