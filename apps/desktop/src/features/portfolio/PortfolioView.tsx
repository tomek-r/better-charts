import { useShallow } from 'zustand/react/shallow';
import { PortfolioCard } from './PortfolioCard';
import { useBridgeActions } from '../bridge/BridgeSessionProvider';
import { useBridgeAccountSelector, useBridgePortfolio } from '../bridge/bridgeSelectors';
import { usePartialCloseAvailable } from '../partial-close/usePartialCloseAvailable';
import { useExecutionPortfolio } from '../execution/ExecutionProvider';

export function PortfolioView() {
  const account = useBridgeAccountSelector(
    useShallow((account) =>
      account
        ? {
            accountLogin: account.accountLogin,
            brokerServer: account.brokerServer,
            currency: account.currency,
            currencyDigits: account.currencyDigits,
          }
        : undefined,
    ),
  );
  const portfolio = useBridgePortfolio();
  const partialCloseAvailable = usePartialCloseAvailable();
  const { chooseSymbolByName } = useBridgeActions();
  const { closingTarget, requestClosePosition } = useExecutionPortfolio();
  if (!portfolio) {
    return null;
  }
  return (
    <PortfolioCard
      portfolio={portfolio}
      account={account}
      onOpenSymbol={chooseSymbolByName}
      partialCloseAvailable={partialCloseAvailable}
      closingTarget={closingTarget}
      requestClosePosition={requestClosePosition}
    />
  );
}
