import { renderHook } from '@testing-library/react';
import type { BridgeSessionStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeSessionStores, createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import type { ExecutionStoreState } from '../../src/features/execution/useExecutionCommands';
import { useReversePosition } from '../../src/features/execution/useReversePosition';
import type {
  AccountSnapshot,
  BridgeStatus,
  ExecutionQueueView,
  MarketSnapshot,
  OpenPosition,
  QuoteSnapshot,
} from '../../src/shared/bridge/types';
import { createFieldStore, type FieldStore } from '../../src/shared/store/fieldStore';
import { marketSnapshotOf } from './tradingData';

/** The queue view of an idle session whose dispatch gate is open: nothing in flight and nothing pending. */
export const IDLE_QUEUE: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

/** The values a reverse's bridge stores are seeded with before a case changes any of them. */
export interface ReverseBridgeScene {
  readonly status: BridgeStatus;
  readonly account: AccountSnapshot | undefined;
  readonly snapshot: Partial<MarketSnapshot>;
  readonly quote: QuoteSnapshot | undefined;
}

/** The bridge stores a reverse reads, each seeded with the scene's value. */
export function seedReverseBridge(scene: ReverseBridgeScene): BridgeSessionStores {
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  bridgeStores.connection.setState({ status: scene.status });
  bridgeStores.account.setState({ account: scene.account });
  bridgeStores.market.setState({ snapshot: marketSnapshotOf(scene.snapshot) });
  bridgeStores.quote.setState({ quote: scene.quote });
  return bridgeStores;
}

/** The execution store a reverse writes to: an idle queue and no command slot or outcome line, unless overridden. */
export function reverseStore(overrides: Partial<ExecutionStoreState> = {}): FieldStore<ExecutionStoreState> {
  return createFieldStore<ExecutionStoreState>({
    executionQueue: IDLE_QUEUE,
    closingTarget: undefined,
    closeCancelStatus: undefined,
    ...overrides,
  });
}

/** The reverse the mounted hook hands out: it sends the close, then the opposite leg, for one position. */
export type ReverseAction = (position: OpenPosition) => Promise<void>;

/** A mounted reverse: its bridge stores, the execution store it writes to, and the reverse the hook hands out now. */
export interface ReverseMount {
  readonly bridgeStores: BridgeSessionStores;
  readonly store: FieldStore<ExecutionStoreState>;
  reverse(): ReverseAction;
}

/** Mounts useReversePosition on bridge stores seeded with the scene and an execution store with the overrides. */
export function mountReverseHook(
  scene: ReverseBridgeScene,
  overrides: Partial<ExecutionStoreState> = {},
): ReverseMount {
  const bridgeStores = seedReverseBridge(scene);
  const store = reverseStore(overrides);
  const hook = renderHook(() => useReversePosition({ bridgeStores, store }));
  return { bridgeStores, store, reverse: () => hook.result.current };
}

/** The ticket fields a market order of a reverse's opposite leg carries, the same wire shape for either side. */
export interface MarketTicket {
  readonly accountLogin: string;
  readonly brokerServer: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly orderKind: 'market';
  readonly volume: string;
  readonly entry: string;
  readonly stopLoss: null;
  readonly takeProfit: null;
  readonly timeInForce: null;
  readonly limitPrice: null;
}

/** The market ticket a reverse sends for its opposite leg, addressed to the account the command names. */
export function marketTicketOf(
  side: 'buy' | 'sell',
  account: AccountSnapshot,
  symbol: string,
  volume: string,
  entry: string,
): MarketTicket {
  return {
    accountLogin: account.accountLogin,
    brokerServer: account.brokerServer,
    symbol,
    side,
    orderKind: 'market',
    volume,
    entry,
    stopLoss: null,
    takeProfit: null,
    timeInForce: null,
    limitPrice: null,
  };
}
