// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { CloseCancelStatus, ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import {
  reverseTargetKey,
  useReversePosition,
  type ReversePositionDependencies,
} from '../src/features/execution/useReversePosition';
import type { BridgeStatus, CommandUpdate, OpenPosition } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { IDLE_QUEUE, marketTicketOf, reverseStore, seedReverseBridge } from './helpers/reverseRig';
import {
  accountOf,
  connectedStatusOf,
  marketSnapshotOf,
  orderCheckOf,
  positionOf,
  quoteOf,
} from './helpers/tradingData';

/** The account every command of a reverse is addressed to. */
const ACCOUNT = accountOf({ currencyDigits: undefined });

const SYMBOL = 'EURUSD';

/** The open buy position a reverse closes first, and then opens opposite. */
const POSITION = positionOf({
  ticket: '7001',
  positionId: '7001',
  volume: '0.10',
  priceCurrent: '1.08510',
  profit: '0.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

const CONNECTED: BridgeStatus = connectedStatusOf({
  marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1_700_000_000_000 },
});

const DISCONNECTED: BridgeStatus = connectedStatusOf({
  state: 'disconnected',
  message: 'The local bridge stopped.',
  marketSession: undefined,
});

const QUOTE = quoteOf(SYMBOL, '1.08500', '1.08520', {
  timeMs: 1_700_000_001_000,
  last: '1.08510',
  volume: 12,
  volumeReal: '12',
});

/** The close's terminal answer when the broker rejects it, carrying the broker's own reason. */
const REJECTED_CLOSE: CommandUpdate = {
  commandId: 'close-1',
  status: 'rejected',
  message: 'no such position',
  updatedAtMs: 1_700_000_002_000,
  atUpdate: 1,
};

const FILLED_CLOSE: CommandUpdate = {
  commandId: 'close-1',
  status: 'filled',
  updatedAtMs: 1_700_000_003_000,
  atUpdate: 1,
};

const COMMAND_UPDATE_EVENT = 'execution-command-update';
const ORDER_CHECK_EVENT = 'order-check-result';

/** The draft the accepted OrderCheck hands back for the opposite sell. */
const OPPOSITE_DRAFT_ID = 'draft-9';

/** The fields `request_order_check` and `submit_order` share for the opposite sell, priced at the bid. */
const OPPOSITE_TICKET = marketTicketOf('sell', ACCOUNT, SYMBOL, POSITION.volume, QUOTE.bid);

/** The arguments `close_position` carries for POSITION. */
const CLOSE_PAYLOAD = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  positionId: POSITION.positionId,
  volume: null,
};

/** The OrderCheck the host answers for the opposite sell: accepted, with the draft the submit carries. */
const OPPOSITE_CHECK = orderCheckOf({
  draftVersion: 0,
  draftId: OPPOSITE_DRAFT_ID,
  side: 'sell',
  orderKind: 'market',
  volume: POSITION.volume,
  requestedEntry: QUOTE.bid,
  checkPrice: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  timeInForce: null,
  limitPrice: null,
  checkedAtMs: 1_700_000_003_000,
});

/** The portfolio error an earlier command left on the store. */
const PORTFOLIO_ERROR: CloseCancelStatus = {
  kind: 'error',
  text: 'The close command was rejected.',
  source: 'portfolio',
};

/** The lock line an earlier draft action left on the store while dispatch was disabled. */
const DRAFT_LOCK: CloseCancelStatus = {
  kind: 'locked',
  text: 'Dispatch locked — nothing was sent to MT5. Owner approval required.',
  source: 'draft',
};

/** The lines an earlier command may have left on the store before a reverse starts. */
const PREVIOUS_LINES: readonly { readonly name: string; readonly line: CloseCancelStatus }[] = [
  { name: 'a portfolio error', line: PORTFOLIO_ERROR },
  { name: 'a draft lock', line: DRAFT_LOCK },
];

/** The execution state of a rejected close that released its command slot and wrote its outcome line. */
const STORE_AFTER_REJECTED_CLOSE: ExecutionStoreState = {
  executionQueue: IDLE_QUEUE,
  closingTarget: undefined,
  closeCancelStatus: { kind: 'error', text: 'no such position', source: 'portfolio' },
};

/** The host a case talks to; it is taken down with the case, so the next one starts on real module state. */
let restoreHost: () => void = () => undefined;

afterEach(() => {
  cleanup();
  restoreHost();
  restoreHost = () => undefined;
});

/** Starts the simulated host of one case. */
function openHost(): TauriHost {
  const host = createTauriHost();
  restoreHost = () => host.restore();
  return host;
}

/** Bridge stores of a session that may reverse POSITION, unless the case names another status or chart symbol. */
function bridgeStoresWith(status: BridgeStatus = CONNECTED, chartSymbol = SYMBOL): BridgeSessionStores {
  return seedReverseBridge({
    status,
    account: ACCOUNT,
    snapshot: marketSnapshotOf({ complete: false, candles: [], symbol: chartSymbol, timeframe: undefined }),
    quote: QUOTE,
  });
}

interface ReverseRig {
  /** The reverse callback of the render that committed last. */
  reverse(): (position: OpenPosition) => Promise<void>;
  /** Re-renders the hook with the dependencies the next render hands it. */
  rerender(next: ReversePositionDependencies): void;
  /** Takes the hook's component down while its work may still be in flight. */
  unmount(): void;
}

/** Mounts the reverse on the given stores, with no provider in between: the hook reads nothing else. */
function renderReverse(deps: ReversePositionDependencies): ReverseRig {
  const hook = renderHook((given: ReversePositionDependencies) => useReversePosition(given), {
    initialProps: deps,
  });
  return {
    reverse: () => hook.result.current,
    rerender: (next) => hook.rerender(next),
    unmount: () => hook.unmount(),
  };
}

/** Runs one reverse of POSITION on a mounted rig and waits until it settles. */
async function reverseOnce(rig: ReverseRig): Promise<void> {
  await act(async () => {
    await rig.reverse()(POSITION);
  });
}

/** What the execution store held at the moment `close_position` reached the host. */
interface StoreAtSend {
  readonly closingTarget: string | undefined;
  readonly closeCancelStatus: CloseCancelStatus | undefined;
}

for (const previous of PREVIOUS_LINES) {
  test(`the reverse clears ${previous.name} before it sends the close`, async () => {
    const store = reverseStore({ closeCancelStatus: previous.line });
    const host = openHost();
    const atSend: StoreAtSend[] = [];
    host.replies.close_position = () => {
      const state = store.getState();
      atSend.push({ closingTarget: state.closingTarget, closeCancelStatus: state.closeCancelStatus });
      void host.emit(COMMAND_UPDATE_EVENT, REJECTED_CLOSE);
      return REJECTED_CLOSE.commandId;
    };
    const rig = renderReverse({ bridgeStores: bridgeStoresWith(), store });

    await reverseOnce(rig);

    expect(atSend).toStrictEqual([
      { closingTarget: reverseTargetKey(POSITION.positionId), closeCancelStatus: undefined },
    ]);
    expect(store.getState()).toStrictEqual(STORE_AFTER_REJECTED_CLOSE);
  });
}

test('the reverse leaves the previous line cleared once the opposite side was submitted', async () => {
  const store = reverseStore({ closeCancelStatus: PORTFOLIO_ERROR });
  const host = openHost();
  host.replies.close_position = () => {
    void host.emit(COMMAND_UPDATE_EVENT, FILLED_CLOSE);
    return FILLED_CLOSE.commandId;
  };
  host.replies.request_order_check = () => {
    void host.emit(ORDER_CHECK_EVENT, OPPOSITE_CHECK);
    return null;
  };
  host.replies.submit_order = () => null;
  const rig = renderReverse({ bridgeStores: bridgeStoresWith(), store });

  await reverseOnce(rig);

  expect(host.calls.map((call) => call.command)).toStrictEqual([
    'close_position',
    'request_order_check',
    'submit_order',
  ]);
  expect(host.calls[0].payload).toStrictEqual(CLOSE_PAYLOAD);
  expect(host.calls[1].payload).toStrictEqual({ ...OPPOSITE_TICKET, draftVersion: 0 });
  expect(host.calls[2].payload).toStrictEqual({ ...OPPOSITE_TICKET, draftId: OPPOSITE_DRAFT_ID });
  expect(store.getState().closeCancelStatus).toBeUndefined();
  expect(store.getState().closingTarget).toBeUndefined();
});

test('the reverse keeps its identity while the same stores are handed to it again', () => {
  const store = reverseStore();
  const bridgeStores = bridgeStoresWith();
  const rig = renderReverse({ bridgeStores, store });
  const firstReverse = rig.reverse();

  rig.rerender({ bridgeStores, store });

  expect(rig.reverse()).toBe(firstReverse);
});

interface DependencySwap {
  readonly name: string;
  /** The refusal the dependencies of the next render earn, and of the first render they do not. */
  readonly refusal: string;
  /** The dependencies of the first render and of the one after it. */
  readonly renders: () => {
    readonly first: ReversePositionDependencies;
    readonly next: ReversePositionDependencies;
  };
}

/** One case per dependency the reverse is allowed to follow to the render that committed last. */
const DEPENDENCY_SWAPS: readonly DependencySwap[] = [
  {
    name: 'a new execution store',
    refusal: 'Another close or reverse is still in progress.',
    renders: () => {
      const bridgeStores = bridgeStoresWith();
      return {
        first: { bridgeStores, store: reverseStore({ closingTarget: 'Close:position:7001' }) },
        next: { bridgeStores, store: reverseStore({ closingTarget: 'Close:position:7002' }) },
      };
    },
  },
  {
    name: 'new bridge stores',
    refusal: `Switch the chart to ${SYMBOL} before reversing this position.`,
    renders: () => ({
      first: {
        bridgeStores: bridgeStoresWith(DISCONNECTED),
        store: reverseStore(),
      },
      next: {
        bridgeStores: bridgeStoresWith(CONNECTED, 'GBPUSD'),
        store: reverseStore(),
      },
    }),
  },
];

for (const swap of DEPENDENCY_SWAPS) {
  test(`the reverse reads ${swap.name} from the render that committed last`, async () => {
    const host = openHost();
    const { first, next } = swap.renders();
    const rig = renderReverse(first);
    const firstReverse = rig.reverse();

    rig.rerender(next);
    await reverseOnce(rig);

    expect(rig.reverse()).not.toBe(firstReverse);
    expect(next.store.getState().closeCancelStatus).toStrictEqual({
      kind: 'error',
      text: swap.refusal,
      source: 'portfolio',
    });
    expect(first.store.getState().closeCancelStatus).toBeUndefined();
    expect(host.calls).toStrictEqual([]);
  });
}

test('a reverse in flight releases the command slot and its outcome even after the hook unmounts', async () => {
  const store = reverseStore();
  const host = openHost();
  let closeSent: () => void = () => undefined;
  const sent = new Promise<void>((resolve) => {
    closeSent = resolve;
  });
  host.replies.close_position = () => {
    closeSent();
    return REJECTED_CLOSE.commandId;
  };
  const rig = renderReverse({ bridgeStores: bridgeStoresWith(), store });
  let inFlight: Promise<void> = Promise.resolve();

  act(() => {
    inFlight = rig.reverse()(POSITION);
  });
  await act(async () => {
    await sent;
  });
  rig.unmount();
  await act(async () => {
    await host.emit(COMMAND_UPDATE_EVENT, REJECTED_CLOSE);
    await inFlight;
  });

  expect(store.getState()).toStrictEqual(STORE_AFTER_REJECTED_CLOSE);
});
