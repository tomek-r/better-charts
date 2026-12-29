import { useBridgeSessionHandles } from '../../bridge/BridgeSessionProvider';
import { useBridgeAccountSelector, useBridgeChartState, useSavedBarsShown } from '../../bridge/bridgeSelectors';
import { accountIdentityKey } from '../../bridge/lastChartSelection/lastChartSelection';

export function ChartTitle() {
  const { symbol, symbolLoading, description } = useBridgeChartState();
  const savedBarsShown = useSavedBarsShown();
  const accountKey = useBridgeAccountSelector((account) =>
    accountIdentityKey(account?.accountLogin, account?.brokerServer),
  );
  const session = useBridgeSessionHandles();
  const pictureSymbol =
    savedBarsShown && !symbol
      ? (session.preloadedSavedBarsRef.current?.selection.symbol ?? session.selection.load(accountKey)?.symbol)
      : undefined;

  return (
    <div className="chart-title">
      <div className="chart-symbol">
        <h1>{pictureSymbol ?? (symbolLoading ? 'Loading symbol…' : (symbol ?? 'Waiting for symbol'))}</h1>
        {!symbolLoading && symbol && description && <span className="chart-symbol-description">{description}</span>}
      </div>
    </div>
  );
}
