import type { AccountSnapshot, BridgeStatus, PortfolioSnapshot } from '../../shared/bridge/types';
import { samePlainValue } from '../../shared/samePlainValue';
import { normalizeAccount, normalizePortfolio } from './bridgePayloadNormalizers';
import type { AccountRefs, PayloadEvent } from './bridgeEventTypes';
import type { SharedBridgeStores } from './bridgeSessionStores';
import { createBridgeSessionWatch } from './bridgeSessionWatch';
import type { BridgeEffectRun } from './market/bridgeMarketRuntime';

/** The shared effect run: whether its listeners are disposed and the last bridge state it heard. */
export type SharedBridgeRun = Pick<BridgeEffectRun, 'disposed' | 'bridgeState'>;

interface SharedBridgeHandlersDependencies {
  run: SharedBridgeRun;
  stores: SharedBridgeStores;
  accountRefs: AccountRefs;
}

/** True when the bridge republished the account unchanged, so the store has nothing new to render. */
export function sameAccountSnapshot(current: AccountSnapshot | undefined, next: AccountSnapshot): boolean {
  if (!current) {
    return false;
  }
  return samePlainValue(current, next);
}

/**
 * Status, account and portfolio events: they decide when a session starts over and which account owns
 * the data, so every chart reads the same answer.
 */
export function createSharedBridgeHandlers({
  run,
  stores,
  accountRefs: { accountLoginRef, brokerServerRef },
}: SharedBridgeHandlersDependencies) {
  const { setStatus } = stores.connection.setters;
  const { setAccount } = stores.account.setters;
  const { setPortfolio } = stores.portfolio.setters;
  const sessionWatch = createBridgeSessionWatch(run);
  const { rememberBridgeIdentity } = sessionWatch;

  /** Drops what the account of the session that is over owned, so the next session starts clean. */
  const forgetSessionAccount = (): void => {
    // The portfolio belonged to the account that published it: left set, it would render the old
    // session's positions until the new session publishes its own.
    setPortfolio(undefined);
    // These refs gate every event of the next session; its own account snapshot sets them again.
    accountLoginRef.current = undefined;
    brokerServerRef.current = undefined;
  };

  const onBridgeStatus = (event: PayloadEvent<BridgeStatus>) => {
    if (run.disposed) {
      return;
    }
    const next = event.payload;
    sessionWatch.applyBridgeStatus(next, forgetSessionAccount);
    setStatus(next);
  };

  const onAccountSnapshot = (event: PayloadEvent<AccountSnapshot>) => {
    if (run.disposed) {
      return;
    }
    const nextAccount = normalizeAccount(event.payload);
    accountLoginRef.current = nextAccount.accountLogin;
    brokerServerRef.current = nextAccount.brokerServer;
    if (!sameAccountSnapshot(stores.account.getState().account, nextAccount)) {
      setAccount(nextAccount);
    }
  };

  const onPortfolioSnapshot = (event: PayloadEvent<PortfolioSnapshot>) => {
    if (run.disposed) {
      return;
    }
    const payload = event.payload;
    const sameAccount = payload.accountLogin === accountLoginRef.current;
    // An older bridge omits the server: the login alone then decides, as it always did.
    const sameBrokerServer = !payload.brokerServer || payload.brokerServer === brokerServerRef.current;
    if (sameAccount && sameBrokerServer) {
      setPortfolio(normalizePortfolio(payload));
    }
  };

  return { rememberBridgeIdentity, onBridgeStatus, onAccountSnapshot, onPortfolioSnapshot };
}
