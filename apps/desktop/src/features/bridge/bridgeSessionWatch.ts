import { bridgeIdentityKey } from '../../shared/bridge/bridgeIdentity';
import type { BridgeStatus } from '../../shared/bridge/types';
import type { BridgeEffectRun } from './market/bridgeMarketRuntime';

/** The identity a status names, and the one remembered before it: carried state still belongs to it. */
export interface BridgeSessionIdentities {
  incoming: string;
  remembered: string;
}

/**
 * One listener's memory of the bridge identity and state it last heard. The shared part and every chart
 * each keep their own watch, because the order they hear a status in is not defined.
 */
export function createBridgeSessionWatch(run: Pick<BridgeEffectRun, 'bridgeState'>) {
  let bridgeIdentity = '';

  const rememberBridgeIdentity = (status: BridgeStatus): void => {
    bridgeIdentity = bridgeIdentityKey(status);
  };

  /**
   * True when the status starts a new session: it is not a connection, this watch last heard a state that
   * is not a connection, or it names another bridge identity than the remembered one. Answers only.
   */
  const startsNewSession = (next: BridgeStatus): boolean =>
    next.state !== 'connected' ||
    run.bridgeState !== 'connected' ||
    Boolean(bridgeIdentity && bridgeIdentityKey(next) !== bridgeIdentity);

  /**
   * The steps every status listener shares: decide whether the status starts a new session, let the
   * listener reset what the new session must not inherit, then remember the identity and state the next
   * status is compared against. Answers whether the session started.
   */
  const applyBridgeStatus = (
    status: BridgeStatus,
    resetForSession: (identities: BridgeSessionIdentities) => void,
  ): boolean => {
    const sessionReset = startsNewSession(status);
    const incoming = bridgeIdentityKey(status);
    if (sessionReset) {
      resetForSession({ incoming, remembered: bridgeIdentity });
    }
    bridgeIdentity = incoming;
    run.bridgeState = status.state;
    return sessionReset;
  };

  return { rememberBridgeIdentity, startsNewSession, applyBridgeStatus };
}
