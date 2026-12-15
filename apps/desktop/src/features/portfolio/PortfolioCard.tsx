import type { PortfolioSnapshot } from '../../shared/bridge/types';
import type { ConfirmPositionClose, ConfirmPositionReverse } from '../execution/ExecutionProvider';
import { closeTargetKey, type ExecutionCommandState } from '../execution/useExecutionCommands';
import type { PortfolioAccount } from './accountAmount';
import { PortfolioRow } from './PortfolioRow';

const MAX_VISIBLE_POSITIONS = 8;

/** "1 position", "2 positions": the noun is plural for every count but one. */
function countLabel(count: number, singularNoun: string): string {
  return `${count} ${singularNoun}${count === 1 ? '' : 's'}`;
}

export function PortfolioCard({
  portfolio,
  account,
  activeSymbol,
  onOpenSymbol,
  partialCloseAvailable,
  closingTarget,
  requestClosePosition,
  confirmPositionClose,
  confirmPositionReverse,
}: {
  portfolio: PortfolioSnapshot;
  account: PortfolioAccount;
  /** The chart symbol a reversal opens its opposite side on. */
  activeSymbol: string | undefined;
  onOpenSymbol: (symbol: string) => Promise<void>;
  partialCloseAvailable: boolean;
  closingTarget: string | undefined;
  requestClosePosition: ExecutionCommandState['requestClosePosition'];
  confirmPositionClose: ConfirmPositionClose;
  confirmPositionReverse: ConfirmPositionReverse;
}) {
  if (portfolio.positions.length === 0) {
    return null;
  }

  return (
    <section className="portfolio-card" aria-label="Open positions">
      <div className="portfolio-heading">
        <h3>Positions</h3>
        <span>{countLabel(portfolio.positions.length, 'position')}</span>
      </div>
      <div className="portfolio-list">
        {portfolio.positions.slice(0, MAX_VISIBLE_POSITIONS).map((item) => (
          <PortfolioRow
            key={item.positionId}
            position={item}
            account={account}
            activeSymbol={activeSymbol}
            partialCloseAvailable={partialCloseAvailable}
            closing={closingTarget === closeTargetKey(item.positionId)}
            commandInFlight={closingTarget !== undefined}
            onOpenSymbol={onOpenSymbol}
            onClose={(volume) => requestClosePosition('portfolio', item.positionId, undefined, volume)}
            onConfirmClose={(volume) => confirmPositionClose(item.positionId, volume)}
            onReverse={() => confirmPositionReverse(item.positionId)}
          />
        ))}
      </div>
      {portfolio.positions.length > MAX_VISIBLE_POSITIONS && (
        <p className="portfolio-more">{portfolio.positions.length - MAX_VISIBLE_POSITIONS} more hidden</p>
      )}
    </section>
  );
}
