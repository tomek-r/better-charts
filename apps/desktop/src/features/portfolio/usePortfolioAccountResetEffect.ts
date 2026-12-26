import { useEffect, useRef } from 'react';
import type { BridgeSessionState } from '../bridge/bridgeSession';

/** The account a portfolio belongs to; a login alone is shared by different brokers. */
interface PortfolioAccountIdentity {
  accountLogin: string;
  brokerServer: string;
}

function isSamePortfolioAccount(first: PortfolioAccountIdentity, second: PortfolioAccountIdentity): boolean {
  return first.accountLogin === second.accountLogin && first.brokerServer === second.brokerServer;
}

/**
 * Portfolio guard: drops the portfolio as soon as the account identity changes,
 * so positions from the previous account can never render against the new one.
 *
 * Registered at its fixed slot inside `LifecycleAccountAndCheck` (between the
 * timeframe reset and the ticket entry seed), which is why this stays a single
 * effect with a frozen dependency list.
 */
export function usePortfolioAccountResetEffect(session: Pick<BridgeSessionState, 'account' | 'setPortfolio'>): void {
  const { account, setPortfolio } = session;
  const accountLogin = account?.accountLogin;
  const brokerServer = account?.brokerServer;
  const currency = account?.currency;
  const previousAccountRef = useRef<PortfolioAccountIdentity | undefined>(undefined);
  useEffect(() => {
    const identity =
      accountLogin !== undefined && brokerServer !== undefined ? { accountLogin, brokerServer } : undefined;
    const previous = previousAccountRef.current;
    // The run's first account is no switch. Two brokers can report the same login and currency, so only
    // the login-and-server pair tells a switch apart.
    const switchedAccount =
      previous !== undefined && (identity === undefined || !isSamePortfolioAccount(previous, identity));
    previousAccountRef.current = identity;
    setPortfolio((current) => {
      if (!current || switchedAccount) {
        return undefined;
      }
      return current.accountLogin === identity?.accountLogin ? current : undefined;
    });
  }, [accountLogin, brokerServer, currency, setPortfolio]);
}
