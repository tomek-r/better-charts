import { act } from '@testing-library/react';
import type {
  AccountSnapshot,
  OpenPosition,
  PendingModification,
  PortfolioSnapshot,
} from '../../src/shared/bridge/types';
import type { TauriCall } from './tauriHost';
import { accountOf, portfolioOf } from './tradingData';

/** The demo login the execution tests trade on; a file moves only the account fields it reads. */
const EXECUTION_LOGIN = '50123456';
const EXECUTION_SERVER = 'Broker-Demo';

/** One staged drag the backend is asked to modify: its draft, the target key held in flight and the payload sent. */
export interface ModifyOrderCase {
  readonly name: string;
  readonly draft: PendingModification;
  /** The in-flight target key while `modify_order` is being answered. */
  readonly key: string;
  readonly payload: Record<string, unknown>;
}

/** The account the execution tests address their commands to; `changes` overrides the fields a file needs. */
export function executionAccountOf(changes: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return accountOf({
    accountLogin: EXECUTION_LOGIN,
    brokerServer: EXECUTION_SERVER,
    currencyDigits: undefined,
    ...changes,
  });
}

/** The portfolio the bridge publishes for the execution account, listing the given positions. */
export function portfolioOnExecutionAccount(positions: readonly OpenPosition[]): PortfolioSnapshot {
  return portfolioOf({ accountLogin: EXECUTION_LOGIN, brokerServer: EXECUTION_SERVER, positions: [...positions] });
}

/** The close_position command the app sends for one position of an account, as the host records it. */
export function closePositionCall(account: AccountSnapshot, positionId: string, volume: string | null): TauriCall {
  return {
    command: 'close_position',
    payload: {
      accountLogin: account.accountLogin,
      brokerServer: account.brokerServer,
      positionId,
      volume,
    },
  };
}

/** Lets a command's promise chain finish its host round trip and React flush the outcome it reached. */
export async function flushCommand(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}
