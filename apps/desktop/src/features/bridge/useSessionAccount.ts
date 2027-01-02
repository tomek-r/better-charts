import { useBridgeAccountSelector, useBridgeConnectionSelector } from './bridgeSelectors';

/** The two halves of the account the session shows, before they are keyed into an identity. */
export interface SessionAccount {
  readonly login: string | undefined;
  readonly server: string | undefined;
}

/**
 * The login and server of the account the session shows: the account snapshot's, or the connection
 * status's while no snapshot has landed yet.
 */
export function useSessionAccount(): SessionAccount {
  const accountLogin = useBridgeAccountSelector((account) => account?.accountLogin);
  const accountBrokerServer = useBridgeAccountSelector((account) => account?.brokerServer);
  const statusAccount = useBridgeConnectionSelector(({ status }) => status.account);
  const statusServer = useBridgeConnectionSelector(({ status }) => status.server);
  return { login: accountLogin || statusAccount, server: accountBrokerServer || statusServer };
}
