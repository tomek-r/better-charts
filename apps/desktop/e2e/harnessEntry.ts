import 'virtual:palette.css';
import '../src/styles.css';

const harnessLoaders = {
  drawingSettings: () => import('./helpers/drawingSettingsHarness'),
  datePicker: () => import('./helpers/datePickerHarness'),
  fieldStore: () => import('./helpers/fieldStoreHarness'),
  modalDialog: () => import('./helpers/modalDialogHarness'),
  providerIsolation: () => import('./helpers/providerIsolationHarness'),
  liveCandle: () => import('./helpers/liveCandleHarness'),
  twoChartOrder: () => import('./helpers/twoChartOrderHarness'),
  defaultTool: () => import('./helpers/defaultToolHarness'),
  marketDataForwarding: () => import('./helpers/marketDataForwardingHarness'),
  sharedBridge: () => import('./helpers/sharedBridgeHarness'),
  chartBridge: () => import('./helpers/chartBridgeHarness'),
  chartWorkspace: () => import('./helpers/chartWorkspaceHarness'),
} as const;

export type E2EHarnessMap = {
  [K in keyof typeof harnessLoaders]: () => ReturnType<(typeof harnessLoaders)[K]>;
};

(window as unknown as { __E2E_HARNESS__?: E2EHarnessMap }).__E2E_HARNESS__ = harnessLoaders;
