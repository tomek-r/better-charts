import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useChartWorkspace, type ChartWorkspaceState } from './workspace/useChartWorkspace';
import { createChartWorkspace, type ChartWorkspace } from './workspace/chartWorkspace';
import { DrawingContextProvider } from '../tools/DrawingContextProvider';
import { useRequiredContext } from '../../shared/context/useRequiredContext';

export type ChartWorkspaceResources = Pick<
  ChartWorkspaceState,
  | 'chartHost'
  | 'chart'
  | 'adapterRef'
  | 'chartBridge'
  | 'stagedOrderState'
  | 'positionOverlayState'
  | 'priceLinesState'
  | 'dragModifyRef'
  | 'closeActionsRef'
  | 'partialCloseChipPortRef'
  | 'instrumentDigitsRef'
  | 'stagedActiveRef'
  | 'setPendingModification'
>;

const RuntimeContext = createContext<ChartWorkspaceState | null>(null);
const ResourcesContext = createContext<ChartWorkspaceResources | null>(null);

/** The refs and the bridge a workspace hands to the pane, the header and the ticket that share it. */
function pickResources(workspace: ChartWorkspace): ChartWorkspaceResources {
  return {
    chartHost: workspace.chartHost,
    chart: workspace.chart,
    adapterRef: workspace.adapterRef,
    chartBridge: workspace.chartBridge,
    stagedOrderState: workspace.stagedOrderState,
    positionOverlayState: workspace.positionOverlayState,
    priceLinesState: workspace.priceLinesState,
    dragModifyRef: workspace.dragModifyRef,
    closeActionsRef: workspace.closeActionsRef,
    partialCloseChipPortRef: workspace.partialCloseChipPortRef,
    instrumentDigitsRef: workspace.instrumentDigitsRef,
    stagedActiveRef: workspace.stagedActiveRef,
    setPendingModification: workspace.setPendingModification,
  };
}

/** Provides the workspace a caller already holds, so two places can read the one chart's state. */
export function ChartWorkspaceScope({ workspace, children }: { workspace: ChartWorkspace; children: ReactNode }) {
  const runtime = useChartWorkspace(workspace);
  // Built once per workspace: every member is a ref or a stable setter, so the record never needs rebuilding.
  const resources = useMemo<ChartWorkspaceResources>(() => pickResources(workspace), [workspace]);

  return (
    <RuntimeContext value={runtime}>
      <ResourcesContext value={resources}>
        <DrawingContextProvider
          activeChartToolId={runtime.activeChartToolId}
          selectChartTool={workspace.selectChartTool}
          inlineTextEditStore={workspace.inlineTextEditStore}
        >
          {children}
        </DrawingContextProvider>
      </ResourcesContext>
    </RuntimeContext>
  );
}

/** Creates the workspace its chart lives in and keeps it for the provider's lifetime. */
export function ChartWorkspaceProvider({ children }: { children: ReactNode }) {
  const [workspace] = useState<ChartWorkspace>(createChartWorkspace);
  return <ChartWorkspaceScope workspace={workspace}>{children}</ChartWorkspaceScope>;
}

/** Full mutable workspace state for lifecycle and integration components only. */
export function useChartWorkspaceRuntime(): ChartWorkspaceState {
  return useRequiredContext(RuntimeContext, 'useChartWorkspaceRuntime must be used inside ChartWorkspaceProvider.');
}

/** Stable chart refs shared with bridge, ticket, and execution domains. */
export function useChartResources(): ChartWorkspaceResources {
  return useRequiredContext(ResourcesContext, 'useChartResources must be used inside ChartWorkspaceProvider.');
}
