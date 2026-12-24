import { useStoreField } from '../../../shared/store/fieldStore';
import type { ChartWorkspace } from './chartWorkspace';

/**
 * The one chart workspace as React reads it: the workspace's refs, bridge and draft flows beside the values its
 * store holds, subscribed so a change of the active tool or the pending draft reaches the chart's consumers.
 */
export function useChartWorkspace(workspace: ChartWorkspace) {
  const [activeChartToolId] = useStoreField(workspace.fieldStore, 'activeChartToolId');
  const [pendingModification] = useStoreField(workspace.fieldStore, 'pendingModification');
  const [tradingSyncTick] = useStoreField(workspace.fieldStore, 'tradingSyncTick');
  return {
    stagedOrderState: workspace.stagedOrderState,
    positionOverlayState: workspace.positionOverlayState,
    priceLinesState: workspace.priceLinesState,
    dragModifyRef: workspace.dragModifyRef,
    closeActionsRef: workspace.closeActionsRef,
    partialCloseChipPortRef: workspace.partialCloseChipPortRef,
    instrumentDigitsRef: workspace.instrumentDigitsRef,
    stagedActiveRef: workspace.stagedActiveRef,
    chartHost: workspace.chartHost,
    chart: workspace.chart,
    pointerMovedRef: workspace.pointerMovedRef,
    momentPickedRef: workspace.momentPickedRef,
    rangeShownRef: workspace.rangeShownRef,
    adapterRef: workspace.adapterRef,
    chartBridge: workspace.chartBridge,
    fieldStore: workspace.fieldStore,
    pendingModification,
    setPendingModification: workspace.setPendingModification,
    tradingSyncTick,
    recordDraft: workspace.recordDraft,
    applyPositionModify: workspace.applyPositionModify,
    applyOrderModify: workspace.applyOrderModify,
    applyOrderLevelModify: workspace.applyOrderLevelModify,
    applyLevelClear: workspace.applyLevelClear,
    activeChartToolId,
    selectChartTool: workspace.selectChartTool,
  };
}

export type ChartWorkspaceState = ReturnType<typeof useChartWorkspace>;
