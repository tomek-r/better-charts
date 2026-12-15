import { useShallow } from 'zustand/react/shallow';
import { PortfolioCard } from './PortfolioCard';
import { useBridgeActions } from '../bridge/BridgeSessionProvider';
import { useBridgeAccountSelector, useBridgeChartState, useBridgePortfolio } from '../bridge/bridgeSelectors';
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
  const { closingTarget, requestClosePosition, confirmPositionClose, confirmPositionReverse } = useExecutionPortfolio();
  // A reverse opens the opposite side on the active chart symbol, so the row offers it for that symbol only.
  const { symbol: activeSymbol } = useBridgeChartState();
  if (!portfolio) {
    return null;
  }
  return (
    <PortfolioCard
      portfolio={portfolio}
      account={account}
      activeSymbol={activeSymbol}
      onOpenSymbol={chooseSymbolByName}
      partialCloseAvailable={partialCloseAvailable}
      closingTarget={closingTarget}
      requestClosePosition={requestClosePosition}
      confirmPositionClose={confirmPositionClose}
      confirmPositionReverse={confirmPositionReverse}
    />
  );
}
