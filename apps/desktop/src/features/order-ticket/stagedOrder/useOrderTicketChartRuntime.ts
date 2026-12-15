import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { ChartTicketOverlayState } from '../../chart/workspace/useChartWorkspaceMirrorEffects';
import { deriveOrderRiskBasis } from '../sizing/riskBasis';
import { deriveStagedOrderDisplay } from './stagedOrderDisplay';
import { deriveStopLossBand, type StopLossBand } from './stopLossBand';
import { useOrderTicketActions, useOrderTicketStores, type TicketActions } from '../draft/orderTicketContext';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import type { OrderTicketStores } from '../draft/orderTicketStores';

// Stable placeholder used while the ticket is not staged on the chart.
const EMPTY_DISPLAY = { slMoney: undefined, tpMoney: undefined, riskRewardLabel: undefined };

export function useOrderTicketChartRuntime(
  inputs: Pick<OrderTicketInputs, 'instrument' | 'account' | 'snapshot' | 'quote'>,
): ChartTicketOverlayState {
  const stores = useOrderTicketStores();
  const draft = useStore(
    stores.draft,
    useShallow((state) => ({
      unitsMode: state.unitsMode,
      riskAmount: state.riskAmount,
      equityAllocationPercent: state.equityAllocationPercent,
      stagedOnChart: state.stagedOnChart,
      stagedDragging: state.stagedDragging,
      dragSlMoney: state.dragSlMoney,
      riskSide: state.riskSide,
      orderKind: state.orderKind,
      entry: state.entry,
      limitPrice: state.limitPrice,
      stopLoss: state.stopLoss,
      takeProfit: state.takeProfit,
      slOn: state.slOn,
      tpOn: state.tpOn,
      orderVolume: state.orderVolume,
      volumeManual: state.volumeManual,
      draftVersion: state.draftVersion,
    })),
  );
  const broker = useStore(
    stores.broker,
    useShallow((state) => ({
      riskError: state.riskError,
      riskPreview: state.riskPreview,
      riskProjection: state.riskProjection,
    })),
  );
  const { instrument, account, snapshot, quote } = inputs;
  const {
    unitsMode,
    riskAmount,
    equityAllocationPercent,
    stagedOnChart,
    stagedDragging,
    dragSlMoney,
    riskSide,
    orderKind,
    entry,
    limitPrice,
    stopLoss,
    takeProfit,
    slOn,
    tpOn,
    orderVolume,
    volumeManual,
    draftVersion,
  } = draft;
  // Stable between equal bands so the chart mirror effect does not re-run.
  const slBandValue = stagedOnChart
    ? deriveStopLossBand({
        instrument,
        account,
        unitsMode,
        riskBudget: deriveOrderRiskBasis({
          unitsMode,
          riskAmount,
          equity: account?.equity,
          equityAllocationPercent,
          currency: account?.currency,
          currencyDigits: account?.currencyDigits,
          stagedOnChart,
        }).sizingRiskAmount,
        side: riskSide,
        orderKind,
        entry,
        limitPrice,
        quote,
      })
    : undefined;
  const slBandJson = JSON.stringify(slBandValue);
  const slBand = useMemo(
    () => (slBandJson === undefined ? undefined : (JSON.parse(slBandJson) as StopLossBand)),
    [slBandJson],
  );
  const effectiveVolume = orderVolume.trim();
  // Nothing renders off-chart, so skip the derivation entirely until staged.
  const fullDisplay = stagedOnChart
    ? deriveStagedOrderDisplay({
        instrument,
        account,
        snapshot,
        riskSide,
        entry,
        limitPrice,
        orderKind,
        stopLoss,
        takeProfit,
        slOn,
        tpOn,
        effectiveVolume,
        unitsMode,
        volumeManual,
        sizingFailed: broker.riskError !== undefined,
        riskPreview: broker.riskPreview,
        draftVersion,
        lastPreview:
          broker.riskProjection?.draftVersion === draftVersion
            ? broker.riskProjection
            : stores.coordination.riskPreviewDisplayRef.current,
      })
    : undefined;
  const baseDisplay = fullDisplay ?? EMPTY_DISPLAY;
  const display =
    fullDisplay && stagedDragging && unitsMode !== 'units'
      ? { ...fullDisplay, slMoney: dragSlMoney ?? fullDisplay.slMoney }
      : baseDisplay;

  return {
    submitSwapPendingRef: stores.coordination.submitSwapPendingRef,
    stagedPrevPriceRef: stores.coordination.stagedPrevPriceRef,
    stagedOnChart,
    entry,
    stopLoss,
    takeProfit,
    slOn,
    tpOn,
    riskSide,
    orderKind,
    effectiveVolume,
    display,
    slBand,
  };
}

export type OrderTicketChartControls = Pick<
  OrderTicketStores['setters']['draft'],
  | 'setEntry'
  | 'setSlOn'
  | 'setStopLoss'
  | 'setTpOn'
  | 'setTakeProfit'
  | 'setStagedDragging'
  | 'setDragSlMoney'
  | 'setOrderKind'
>;

export function useOrderTicketChartControls(): OrderTicketChartControls {
  const setters = useOrderTicketStores().setters.draft;
  return {
    setEntry: setters.setEntry,
    setSlOn: setters.setSlOn,
    setStopLoss: setters.setStopLoss,
    setTpOn: setters.setTpOn,
    setTakeProfit: setters.setTakeProfit,
    setStagedDragging: setters.setStagedDragging,
    setDragSlMoney: setters.setDragSlMoney,
    setOrderKind: setters.setOrderKind,
  };
}

export type OrderTicketChartActions = Pick<TicketActions, 'clearStagedWidget' | 'unstageOrderDraft' | 'toggleExit'>;

export function useOrderTicketChartActions(): OrderTicketChartActions {
  const actions = useOrderTicketActions();
  return {
    clearStagedWidget: actions.clearStagedWidget,
    unstageOrderDraft: actions.unstageOrderDraft,
    toggleExit: actions.toggleExit,
  };
}
