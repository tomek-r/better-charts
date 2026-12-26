import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { deriveOrderRiskBasis } from '../sizing/riskBasis';
import { stopDistanceGuard } from '../exits/stopDistance';
import type { OrderTicketRiskBasis, OrderTicketRiskPreviewEffectsInput } from './useOrderTicketRiskPreviewEffects';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import { useOrderTicketStores } from '../draft/orderTicketContext';
import { selectDraftOrderGeometry } from '../draft/orderTicketStores';

export type OrderTicketPreviewRuntime = {
  input: OrderTicketRiskPreviewEffectsInput;
  riskBasis: OrderTicketRiskBasis;
};

export function useOrderTicketPreviewRuntime(
  inputs: Pick<OrderTicketInputs, 'snapshot' | 'status' | 'account' | 'instrument' | 'quote'>,
): OrderTicketPreviewRuntime {
  const stores = useOrderTicketStores();
  const draft = useStore(
    stores.draft,
    useShallow((state) => ({
      ...selectDraftOrderGeometry(state),
      limitPrice: state.limitPrice,
      slOn: state.slOn,
      tpOn: state.tpOn,
      unitsMode: state.unitsMode,
      riskAmount: state.riskAmount,
      equityAllocationPercent: state.equityAllocationPercent,
      volumeManual: state.volumeManual,
    })),
  );
  const draftSetters = stores.setters.draft;
  const brokerSetters = stores.setters.broker;
  // No staged stop/limit levels means no guard to evaluate, so skip the work.
  const stopGuard =
    draft.stagedOnChart || draft.slOn || draft.tpOn
      ? stopDistanceGuard(
          inputs.instrument,
          draft.riskSide,
          draft.entry,
          draft.slOn ? draft.stopLoss : undefined,
          draft.tpOn ? draft.takeProfit : undefined,
          inputs.quote,
          draft.orderKind,
          draft.limitPrice,
        )
      : undefined;
  const riskBasis = deriveOrderRiskBasis({
    unitsMode: draft.unitsMode,
    riskAmount: draft.riskAmount,
    equity: inputs.account?.equity,
    equityAllocationPercent: draft.equityAllocationPercent,
    currency: inputs.account?.currency,
    currencyDigits: inputs.account?.currencyDigits,
    stagedOnChart: draft.stagedOnChart,
  });

  return {
    input: {
      snapshot: inputs.snapshot,
      status: inputs.status,
      account: inputs.account,
      ...selectDraftOrderGeometry(draft),
      limitPrice: draft.limitPrice,
      equityAllocationPercent: draft.equityAllocationPercent,
      riskAmount: draft.riskAmount,
      slOn: draft.slOn,
      tpOn: draft.tpOn,
      unitsMode: draft.unitsMode,
      volumeManual: draft.volumeManual,
      stopGuard,
      riskBrokerVersion: stores.coordination.riskBrokerVersion,
      riskPreviewDisplayRef: stores.coordination.riskPreviewDisplayRef,
      riskVersion: stores.coordination.riskVersion,
      pendingRiskRequestRef: stores.coordination.pendingRiskRequestRef,
      setRiskProjection: brokerSetters.setRiskProjection,
      setOrderVolume: draftSetters.setOrderVolume,
      setDraftVersion: draftSetters.setDraftVersion,
      setRiskPreview: brokerSetters.setRiskPreview,
      setRiskError: brokerSetters.setRiskError,
      setRiskLoading: brokerSetters.setRiskLoading,
    },
    riskBasis,
  };
}
