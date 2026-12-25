import { useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AccountSnapshot } from '../../shared/bridge/types';
import { useEventCallback } from '../../shared/identity/useEventCallback';
import { accountEnvironment, environmentLabel } from '../account-badge/accountEnvironment';
import { useBridgeSessionStores } from '../bridge/BridgeSessionProvider';
import { useBridgeAccount, useBridgeAccountSelector, useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { useOpenCharts } from '../open-charts/OpenChartsProvider';
import { clearChartAccountLeftovers, useResetOrderTicket } from '../order-ticket/lifecycle/useResetOrderTicket';
import { AccountSwitchDialog } from './AccountSwitchDialog';

type AccountIdentity = Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>;

/**
 * A switch is a different login or server than the last account this app run
 * saw. The first account and a reconnect to the same account are not switches.
 */
function isAccountSwitch(previous: AccountIdentity | undefined, next: AccountIdentity): boolean {
  return (
    previous !== undefined &&
    (previous.accountLogin !== next.accountLogin || previous.brokerServer !== next.brokerServer)
  );
}

/** "Account was switched to Demo 19219321" — the environment is part of the safety message. */
function accountSwitchMessage(account: AccountSnapshot): string {
  const { kind } = accountEnvironment(account);
  const environment = kind === 'unknown' ? '' : `${environmentLabel(kind)} `;
  return `Account was switched to ${environment}${account.accountLogin}`;
}

/**
 * Renders the switch notice with a live account, so the balance shown inside the
 * dialog keeps updating while it is open. Only mounted once a switch was detected,
 * which keeps the extra account subscription off the hot path.
 */
function LiveAccountSwitchDialog({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const account = useBridgeAccount();
  // Algo-trading permission the connected EA advertised; display only, never a dispatch gate.
  const tradingEnabled = useBridgeConnectionSelector(({ status }) => status.tradingEnabled === true);
  return (
    <AccountSwitchDialog message={message} account={account} tradingEnabled={tradingEnabled} onDismiss={onDismiss} />
  );
}

/**
 * Detects an MT5 login/server change and drops everything bound to the old
 * account: staged and draft orders, sizing previews, OrderCheck/review state
 * and every open chart's pending modification and overlay drag. Chart symbol,
 * timeframe, layout and drawing tools stay. The previous identity is remembered
 * across disconnects (the account store clears on disconnect), so a reconnect
 * to the same account is silent.
 */
export function AccountSwitchGuard() {
  const accountIdentity = useBridgeAccountSelector(
    useShallow((account) =>
      account ? { accountLogin: account.accountLogin, brokerServer: account.brokerServer } : undefined,
    ),
  );
  const { account: accountStore } = useBridgeSessionStores();
  const charts = useOpenCharts();
  const resetTradingTicket = useResetOrderTicket();
  const lastIdentity = useRef<AccountIdentity | undefined>(undefined);
  const [notice, setNotice] = useState<string>();
  const dismiss = useCallback(() => setNotice(undefined), []);

  const announceSwitch = useEventCallback(() => {
    resetTradingTicket();
    // The account was every chart's, so each open chart drops what it still awaited from it.
    for (const chart of charts) {
      clearChartAccountLeftovers(chart.workspace);
    }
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
