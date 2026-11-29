import { useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEventCallback } from '../../shared/identity/useEventCallback';
import { useBridgeSessionStores } from '../bridge/BridgeSessionProvider';
import { useBridgeAccount, useBridgeAccountSelector } from '../bridge/bridgeSelectors';
import { useResetOrderTicket } from '../order-ticket/lifecycle/useResetOrderTicket';
import { AccountSwitchDialog } from './AccountSwitchDialog';
import { accountSwitchMessage, isAccountSwitch, type AccountIdentity } from './accountSwitch';
import { useTradingEnabled } from './useTradingEnabled';

/**
 * Renders the switch notice with a live account, so the balance shown inside the
 * dialog keeps updating while it is open. Only mounted once a switch was detected,
 * which keeps the extra account subscription off the hot path.
 */
function LiveAccountSwitchDialog({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const account = useBridgeAccount();
  const tradingEnabled = useTradingEnabled();
  return (
    <AccountSwitchDialog message={message} account={account} tradingEnabled={tradingEnabled} onDismiss={onDismiss} />
  );
}

/**
 * Detects an MT5 login/server change and drops everything bound to the old
 * account: staged and draft orders, sizing previews, OrderCheck/review state
 * and pending modifications. Chart symbol, timeframe, layout and drawing tools
 * stay. The previous identity is remembered across disconnects (the account
 * store clears on disconnect), so a reconnect to the same account is silent.
 */
export function AccountSwitchGuard() {
  const accountIdentity = useBridgeAccountSelector(
    useShallow((account) =>
      account ? { accountLogin: account.accountLogin, brokerServer: account.brokerServer } : undefined,
    ),
  );
  const { account: accountStore } = useBridgeSessionStores();
  const resetTradingTicket = useResetOrderTicket();
  const lastIdentity = useRef<AccountIdentity | undefined>(undefined);
  const [notice, setNotice] = useState<string>();
  const dismiss = useCallback(() => setNotice(undefined), []);

  const announceSwitch = useEventCallback(() => {
    resetTradingTicket();
    const account = accountStore.getState().account;
    if (account) {
      setNotice(accountSwitchMessage(account));
    }
  });

  const login = accountIdentity?.accountLogin;
  const server = accountIdentity?.brokerServer;
  useEffect(() => {
    if (!login || !server) {
      return;
    }
    const next = { accountLogin: login, brokerServer: server };
    const switched = isAccountSwitch(lastIdentity.current, next);
    lastIdentity.current = next;
    if (switched) {
      announceSwitch();
    }
  }, [login, server, announceSwitch]);

  return notice ? <LiveAccountSwitchDialog message={notice} onDismiss={dismiss} /> : null;
}
