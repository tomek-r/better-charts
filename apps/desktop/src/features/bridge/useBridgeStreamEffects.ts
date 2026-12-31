// Keeps portfolio overlays synchronized with the current bridge snapshot.
import { useEffect } from 'react';
import type { MoneyAccount } from '../../shared/accountFormat';
import { accountMoneyBasis } from '../../shared/money';
import type { ChartController } from '../chart/engine/surface/chartController';
import type { PositionOverlayState } from '../chart/engine/trading/positionOverlayTypes';
import { syncPositionOverlay } from '../chart/engine/trading/overlayLines';
import type { BridgeSessionState } from './bridgeSession';

type BridgeStreamState = Pick<BridgeSessionState, 'snapshot' | 'instrument' | 'portfolio'> & {
  /** The account's money fields alone: a balance or equity tick of it changes nothing this effect renders. */
  account: MoneyAccount | undefined;
  quotePrecision: number | undefined;
};

/** What the overlay needs to show prices and money for the symbol on screen; data of another symbol is ignored. */
function overlayDisplayInputs({
  symbol,
  instrument,
  accountCurrency,
  currencyDigits,
}: {
  symbol: string | undefined;
  instrument: BridgeStreamState['instrument'];
  accountCurrency: string | undefined;
  currencyDigits: number | undefined;
}) {
  const matchingInstrument = instrument?.symbol === symbol ? instrument : undefined;
  const pnlCurrency = accountCurrency?.trim() || undefined;
  const estimatedMoney = accountMoneyBasis(matchingInstrument, pnlCurrency, currencyDigits);
  return { matchingInstrument, pnlCurrency, estimatedMoney };
}

export function useBridgeStreamEffects(
  session: BridgeStreamState,
  {
    chart,
    positionOverlayState,
    tradingSyncTick,
    partialCloseAvailable,
    submitSwapPendingRef,
    clearStagedWidget,
    isActiveChart,
  }: {
    chart: { current: ChartController | null };
    positionOverlayState: { current: PositionOverlayState };
    tradingSyncTick: number;
    partialCloseAvailable: boolean;
    submitSwapPendingRef: { current: boolean };
    clearStagedWidget: () => boolean;
    /** Answers whether this chart is the draft's chart, read when the effect runs rather than rendered. */
    isActiveChart: () => boolean;
  },
): void {
  const { snapshot, instrument, account, portfolio, quotePrecision } = session;
  // Sync our position and pending-order overlays for the active symbol.
  useEffect(() => {
    const instance = chart.current;
    if (!instance) {
      return;
    }
    try {
      const { matchingInstrument, pnlCurrency, estimatedMoney } = overlayDisplayInputs({
        symbol: snapshot.symbol,
        instrument,
        accountCurrency: account?.currency,
        currencyDigits: account?.currencyDigits,
      });
      const changed = syncPositionOverlay(
        positionOverlayState.current,
        portfolio,
        snapshot.symbol,
        matchingInstrument?.digits ?? quotePrecision ?? positionOverlayState.current.digits,
        estimatedMoney,
        pnlCurrency,
        account?.currencyDigits,
        partialCloseAvailable,
        matchingInstrument ? Number(matchingInstrument.pointSize) : undefined,
      );
      // One flag is one promise for the whole window: only the chart the draft belongs to may read it,
      // clear it and swap the frozen staged rows for the live ones.
      const swapPending = isActiveChart() && submitSwapPendingRef.current;
      if (swapPending) {
        submitSwapPendingRef.current = false;
      }
      // The fill landed: swap the frozen staged rows for the live rows in ONE
      // repaint (clearStagedWidget repaints when the widget was painted).
      const stagedWidgetRepainted = swapPending && clearStagedWidget();
      if (changed && !stagedWidgetRepainted) {
        instance.refreshOverlays();
      }
    } catch {
      // Keep the bridge stream alive if an overlay update cannot be applied.
    }
  }, [
    chart,
    positionOverlayState,
    submitSwapPendingRef,
    clearStagedWidget,
    isActiveChart,
    portfolio,
    instrument,
    snapshot.symbol,
    tradingSyncTick,
    partialCloseAvailable,
    account?.currency,
    account?.currencyDigits,
    quotePrecision,
  ]);
}
