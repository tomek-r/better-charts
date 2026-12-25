import { useState, type ReactNode } from 'react';
import {
  SharedBridgeProvider,
  useSharedBridge,
  type SharedBridge,
} from '../../src/features/bridge/SharedBridgeProvider';
import { ChartCanvas } from '../../src/features/chart/ChartCanvas';
import { ChartSettingsProvider } from '../../src/features/chart/chartSettings/ChartSettingsProvider';
import { ChartSettingsDialogHost } from '../../src/features/chart/chartSettings/dialog/ChartSettingsDialogHost';
import { ExecutionProvider } from '../../src/features/execution/ExecutionProvider';
import { ActiveChartScope, OpenChartsScope } from '../../src/features/open-charts/OpenChartsProvider';
import { createOpenChartsStore, type OpenChartsStore } from '../../src/features/open-charts/openChartsStore';
import { AppSettingsProvider } from '../../src/features/settings/AppSettingsProvider';
import { DrawingToolSettingsProvider } from '../../src/features/tools/DrawingContextProvider';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

/** Creates the window's open charts out of the bridge every chart shares. */
type OpenChartsStoreFactory = (shared: SharedBridge) => OpenChartsStore;

/** The chart surfaces and lifecycles a harness mounts, given the store the window holds its charts in. */
type HarnessSurfaces = (openCharts: OpenChartsStore) => ReactNode;

interface HarnessProviderShellProps {
  /** Unset, the window opens on the one chart the app opens on. */
  createOpenCharts?: OpenChartsStoreFactory;
  children: HarnessSurfaces;
}

/** The store one harness window holds, created once from the bridge every chart shares. */
function HarnessOpenCharts({
  createOpenCharts,
  children,
}: {
  createOpenCharts: OpenChartsStoreFactory;
  children: HarnessSurfaces;
}) {
  const shared = useSharedBridge();
  const [openCharts] = useState<OpenChartsStore>(() => createOpenCharts(shared));
  return (
    <OpenChartsScope store={openCharts}>
      <ActiveChartScope>
        <ExecutionProvider>
          <AppSettingsProvider tauriAvailable>{children(openCharts)}</AppSettingsProvider>
        </ExecutionProvider>
      </ActiveChartScope>
    </OpenChartsScope>
  );
}

/**
 * The providers every chart harness renders, nested the way the app nests them, so a harness mounts only the
 * chart surfaces it watches.
 */
export function HarnessProviderShell({ createOpenCharts, children }: HarnessProviderShellProps) {
  const factory = createOpenCharts ?? createOpenChartsStore;
  return (
    <ErrorNotificationsProvider>
      <SharedBridgeProvider>
        <DrawingToolSettingsProvider>
          <HarnessOpenCharts createOpenCharts={factory}>{children}</HarnessOpenCharts>
        </DrawingToolSettingsProvider>
      </SharedBridgeProvider>
    </ErrorNotificationsProvider>
  );
}

/** One chart's own pane surfaces, read from the chart scope they sit inside. */
export function HarnessChartSurface() {
  return (
    <ChartSettingsProvider>
      <ChartSettingsDialogHost>
        <ChartCanvas />
      </ChartSettingsDialogHost>
    </ChartSettingsProvider>
  );
}
