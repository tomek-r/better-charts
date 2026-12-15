import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { OrderTicketOrderCheckEffectsInput } from './useOrderTicketOrderCheckEffects';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import { useOrderTicketActions, useOrderTicketStores } from '../draft/orderTicketContext';
import { selectDraftOrderGeometry } from '../draft/orderTicketStores';

export function useOrderTicketCheckRuntime(
  inputs: Pick<OrderTicketInputs, 'snapshot' | 'status' | 'account'>,
): OrderTicketOrderCheckEffectsInput {
  const stores = useOrderTicketStores();
  const { submitOneClickOrder } = useOrderTicketActions();
  const draft = useStore(
    stores.draft,
    useShallow((state) => ({
      ...selectDraftOrderGeometry(state),
      equityAllocationPercent: state.equityAllocationPercent,
      riskAmount: state.riskAmount,
      slOn: state.slOn,
      tpOn: state.tpOn,
      limitPrice: state.limitPrice,
      timeInForce: state.timeInForce,
      unitsMode: state.unitsMode,
      volumeManual: state.volumeManual,
      stagedDragging: state.stagedDragging,
    })),
  );
  const broker = useStore(
    stores.broker,
    useShallow((state) => ({
      orderCheck: state.orderCheck,
      orderCheckError: state.orderCheckError,
      orderCheckLoading: state.orderCheckLoading,
      riskPreview: state.riskPreview,
    })),
  );
  const draftSetters = stores.setters.draft;
  const brokerSetters = stores.setters.broker;

  return {
    snapshot: inputs.snapshot,
    status: inputs.status,
    account: inputs.account,
    ...draft,
    orderCheck: broker.orderCheck,
    orderCheckError: broker.orderCheckError,
    orderCheckLoading: broker.orderCheckLoading,
    riskPreview: broker.riskPreview,
    orderCheckGeneration: stores.coordination.orderCheckGeneration,
    orderCheckPending: stores.coordination.orderCheckPending,
    oneClickAutoSubmitRef: stores.coordination.oneClickAutoSubmitRef,
    riskVersion: stores.coordination.riskVersion,
    setOrderCheck: brokerSetters.setOrderCheck,
    setOrderCheckError: brokerSetters.setOrderCheckError,
    setOrderCheckLoading: brokerSetters.setOrderCheckLoading,
    setSubmitStatus: brokerSetters.setSubmitStatus,
    setTicketStage: draftSetters.setTicketStage,
    setOrderVolume: draftSetters.setOrderVolume,
    setStopLoss: draftSetters.setStopLoss,
    submitOneClickOrder,
  };
}
