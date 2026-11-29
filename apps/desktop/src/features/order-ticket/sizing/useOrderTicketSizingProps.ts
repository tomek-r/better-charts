import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { deriveOrderRiskBasis } from './riskBasis';
import { orderVolumeIssue } from './volumeRules';
import { useOrderTicketActions, useOrderTicketStores } from '../draft/orderTicketContext';
import type { OrderTicketSizingProps } from '../orderTicketEditorProps';

export function useOrderTicketSizingProps(): OrderTicketSizingProps {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  // Read before the account: risk-percent sizing is the only mode the equity figure feeds, so the
  // other modes select `undefined` and equity ticks never reach this component.
  const unitsMode = useStore(stores.draft, (state) => state.unitsMode);
  const { currency, equity, currencyDigits } = useBridgeAccountSelector(
    useShallow((account) => ({
      currency: account?.currency,
      equity: unitsMode === 'equity' ? account?.equity : undefined,
      currencyDigits: account?.currencyDigits,
    })),
  );
  const instrument = useBridgeMarketSelector((market) => market.instrument);
  const { orderVolume, equityAllocationPercent, riskAmount, stagedOnChart, slOn, stopLossBlank } = useStore(
    stores.draft,
    useShallow((state) => ({
      orderVolume: state.orderVolume,
      equityAllocationPercent: state.equityAllocationPercent,
      riskAmount: state.riskAmount,
      stagedOnChart: state.stagedOnChart,
      slOn: state.slOn,
      stopLossBlank: state.stopLoss.trim() === '',
    })),
  );
  const unitsAutoMode = stores.coordination.unitsAutoMode;
  const basis = deriveOrderRiskBasis({
    unitsMode,
    riskAmount,
    equity,
    equityAllocationPercent,
    currency,
    currencyDigits,
    stagedOnChart,
  });
  return {
    currency,
    instrument,
    unitsMode,
    orderVolume,
    setOrderVolume: stores.setters.draft.setOrderVolume,
    setVolumeManual: stores.setters.draft.setVolumeManual,
    equityAllocationPercent,
    setEquityAllocationPercent: stores.setters.draft.setEquityAllocationPercent,
    riskAmount,
    setRiskAmount: actions.setRiskAmountFromInput,
    applyUnitsMode: actions.applyUnitsMode,
    unitsAutoMode,
    volumeIssue: orderVolumeIssue(orderVolume, instrument),
    equityValue: basis.equityValue,
    riskModeHint: basis.riskModeHint,
    stagedOnChart,
    slOn,
    stopLossBlank,
  };
}
