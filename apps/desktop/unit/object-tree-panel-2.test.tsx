// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { DEFAULT_CHART_SETTINGS, withIndicators } from '../src/features/chart/chartSettings/chartSettings';
import { ChartSettingsScope } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import {
  createChartSettingsRecord,
  type ChartSettingsRecord,
  type SettingsState,
} from '../src/features/chart/chartSettings/chartSettingsRecord';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import { ChartDrawings, type ChartDrawingCommands } from '../src/features/chart/engine/drawings/chartDrawings';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../src/features/chart/engine/drawings/drawingRecord';
import type { DrawingStackEntry, DrawingZOrder } from '../src/features/chart/engine/drawings/drawingStack';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import { IndicatorSelection } from '../src/features/chart/engine/indicators/indicatorSelection';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { IndicatorActionsMenuProvider } from '../src/features/indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { IndicatorSettingsProvider } from '../src/features/indicators/IndicatorSettingsProvider';
import { ObjectTreePanel } from '../src/features/object-tree/ObjectTreePanel';
import { DrawingSettingsProvider } from '../src/features/tools/drawingSettings/DrawingSettingsProvider';
import { createLockStore, LockContext } from '../src/features/tools/lock/lockSettings';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { chartDrawingCommandsOf } from './helpers/chartDrawingCommands';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

afterEach(cleanup);

type SubscriptionKind = 'layer' | 'selection' | 'indicator';
type SubscriptionCounts = Record<SubscriptionKind, number>;

interface PanelScene {
  readonly records: readonly ChartDrawingRecord[];
  /** The stack bottom to top, as the chart's one drawing order holds it. */
  readonly stack: readonly DrawingStackEntry[];
}

interface DrawingSpec {
  readonly id: string;
  readonly toolId: string;
  readonly zOrder?: number;
  readonly paneId?: string;
}

const TRENDLINE_TOOL_ID = 'trendline';
const SMA_INSTANCE_ID = 'sma-1';
const RSI_INSTANCE_ID = 'rsi-1';
const PRICE_DRAWING_ID = 'price-1';
const OWN_DRAWING_ID = 'own-1';
const SMA_NAME = 'SMA 5 close';
const RSI_NAME = 'RSI 7 open';
const SECOND_RSI_NAME = 'RSI 21 high';

function drawingOf(spec: DrawingSpec): ChartDrawingRecord {
  return {
    id: spec.id,
    toolId: spec.toolId,
    locked: false,
    visible: true,
    belowBars: false,
    ...(spec.zOrder === undefined ? {} : { zOrder: spec.zOrder }),
    ...(spec.paneId === undefined ? {} : { paneId: spec.paneId }),
    timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
    settings: {},
    points: [{ timeMs: 1_700_000_000_000, price: '1.08500' }],
  };
}

function indicatorOf(instanceId: string, definitionId: string, settings: SettingValues): SavedIndicator {
  return { instanceId, definitionId, settings };
}

const PRICE_DRAWING = drawingOf({ id: PRICE_DRAWING_ID, toolId: TRENDLINE_TOOL_ID, zOrder: 1000 });
const OWN_DRAWING = drawingOf({
  id: OWN_DRAWING_ID,
  toolId: TRENDLINE_TOOL_ID,
  zOrder: 100,
  paneId: RSI_INSTANCE_ID,
});
const SMA_INDICATOR = indicatorOf(SMA_INSTANCE_ID, 'sma', { length: 5, source: 'close' });
const RSI_INDICATOR = indicatorOf(RSI_INSTANCE_ID, 'rsi', { length: 7, source: 'open' });
const SECOND_RSI_INDICATOR = indicatorOf('rsi-2', 'rsi', { length: 21, source: 'high' });

/** One scene from its topmost layer first, which is how the object tree lists them. */
function sceneOf(topFirst: readonly (ChartDrawingRecord | 'bars')[]): PanelScene {
  const records = topFirst.filter((entry): entry is ChartDrawingRecord => entry !== 'bars');
  const stack = [...topFirst]
    .reverse()
    .map<DrawingStackEntry>((entry) =>
      entry === 'bars' ? { kind: 'bars' } : { kind: 'drawing', ref: { toolId: entry.toolId, drawingId: entry.id } },
    );
  return { records, stack };
}

function drawingCommands(scene: PanelScene, zOrderCalls: DrawingZOrder[][]): ChartDrawingCommands {
  return chartDrawingCommandsOf({
    exportDrawings: () => [...scene.records],
    drawingStack: () => scene.stack,
    setDrawingZOrders: (heights) => {
      zOrderCalls.push([...heights]);
    },
  });
}

function countSubscriptions(
  subscriptions: SubscriptionCounts,
  kind: SubscriptionKind,
  subscribe: () => () => void,
): () => void {
  subscriptions[kind] += 1;
  const stop = subscribe();
  return () => {
    subscriptions[kind] -= 1;
    stop();
  };
}

class ObservedDrawings extends ChartDrawings {
  constructor(
    commands: ChartDrawingCommands,
    repaint: () => void,
    private readonly subscriptions: SubscriptionCounts,
  ) {
    super(commands, repaint);
  }

  override subscribeLayerList(listener: () => void): () => void {
    return countSubscriptions(this.subscriptions, 'layer', () => super.subscribeLayerList(listener));
  }

  override subscribeSelection(listener: (selection: ChartDrawingSelection | null) => void): () => void {
    return countSubscriptions(this.subscriptions, 'selection', () => super.subscribeSelection(listener));
  }
}

class ObservedIndicatorSelection extends IndicatorSelection {
  constructor(private readonly subscriptions: SubscriptionCounts) {
    super(() => undefined);
  }

  override subscribe(listener: (instanceId: string | null) => void): () => void {
    return countSubscriptions(this.subscriptions, 'indicator', () => super.subscribe(listener));
  }
}

interface PanelOptions {
  readonly scene: PanelScene;
  readonly indicators: readonly SavedIndicator[];
  readonly indicatorsLocked?: boolean;
}

interface PanelRig {
  readonly view: ReturnType<typeof render>;
  readonly zOrderCalls: DrawingZOrder[][];
  readonly settingsRecord: ChartSettingsRecord;
  readonly subscriptions: SubscriptionCounts;
}

function renderPanel(options: PanelOptions): PanelRig {
  const workspace = createChartWorkspace();
  const zOrderCalls: DrawingZOrder[][] = [];
  const subscriptions: SubscriptionCounts = { layer: 0, selection: 0, indicator: 0 };
  const drawings = new ObservedDrawings(drawingCommands(options.scene, zOrderCalls), () => undefined, subscriptions);
  const indicatorSelection = new ObservedIndicatorSelection(subscriptions);
  workspace.chart.current = { drawings, indicatorSelection } as unknown as ChartController;

  const settingsRecord = createChartSettingsRecord();
  const settingsState: SettingsState = {
    scopeKey: undefined,
    template: DEFAULT_CHART_SETTINGS,
    kept: withIndicators(DEFAULT_CHART_SETTINGS, options.indicators),
    preview: undefined,
    chosenByUser: false,
  };
  settingsRecord.fieldStore.setters.setState(settingsState);

  // The lock's storage stays in memory, so no case reads what another one left in localStorage.
  const lockStore = createLockStore({ getItem: () => null, setItem: () => undefined });
  if (options.indicatorsLocked === true) {
    lockStore.setState({ indicatorsLocked: true });
  }

  const session = createIsolatedBridgeSession({ workspace });
  const view = render(
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={settingsRecord}>
            <LockContext value={lockStore}>
              <DrawingSettingsProvider>
                <IndicatorSettingsProvider>
                  <IndicatorActionsMenuProvider>
                    <ObjectTreePanel />
                  </IndicatorActionsMenuProvider>
                </IndicatorSettingsProvider>
              </DrawingSettingsProvider>
            </LockContext>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>,
  );
  return { view, zOrderCalls, settingsRecord, subscriptions };
}

function groupOf(label: string): HTMLElement {
  const group = screen.getAllByRole('group').find((candidate) => candidate.getAttribute('aria-label') === label);
  if (group === undefined) {
    throw new Error(`No pane group labelled ${label}`);
  }
  return group;
}

function listOf(group: HTMLElement): HTMLUListElement {
  const list = group.querySelector<HTMLUListElement>('ul.object-tree-list');
  if (list === null) {
    throw new Error('The pane group holds no list.');
  }
  return list;
}

function rowsOf(list: HTMLElement): HTMLLIElement[] {
  return [...list.querySelectorAll<HTMLLIElement>('li.object-tree-row')];
}

/**
 * The rows of the pane's list, once it is checked to hold drawings beside indicators and to stay out of the tab order.
 */
function drawingsAndIndicatorsRowsOf(paneLabel: string): HTMLLIElement[] {
  const list = listOf(groupOf(paneLabel));
  expect(list.getAttribute('aria-label')).toBe('Drawings and indicators');
  expect(list.getAttribute('tabindex')).toBe('-1');
  return rowsOf(list);
}

function rowName(row: HTMLElement): string {
  const label = row.querySelector('span.object-tree-row-label');
  if (label === null) {
    throw new Error('The row holds no label.');
  }
  return label.textContent ?? '';
}

function altArrowDown(rows: readonly HTMLElement[], index: number): void {
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`No row at index ${index}`);
  }
  const nameButton = row.querySelector<HTMLButtonElement>('button.object-tree-row-name');
  if (nameButton === null) {
    throw new Error(`Row ${index} holds no name button.`);
  }
  fireEvent.keyDown(nameButton, { key: 'ArrowDown', altKey: true });
}

test('the price pane lists its rows topmost first with the heading and the list tab stop', () => {
  renderPanel({ scene: sceneOf([PRICE_DRAWING, 'bars']), indicators: [SMA_INDICATOR] });

  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Object tree');
  expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['Price pane']);

  const rows = drawingsAndIndicatorsRowsOf('Price pane');
  expect(rows.map(rowName)).toEqual(['Trendline', SMA_NAME, 'Price bars']);
  expect(rows.map((row) => row.getAttribute('class'))).toEqual([
    'object-tree-row',
    'object-tree-row object-tree-indicator-row',
    'object-tree-row object-tree-bars-row',
  ]);
  expect(rows.map((row) => row.getAttribute('data-row-index'))).toEqual(['0', '1', '2']);
  expect(rows.map((row) => row.getAttribute('draggable'))).toEqual(['true', 'true', 'true']);
  expect(rows[0]?.getAttribute('data-drawing-id')).toBe(PRICE_DRAWING_ID);
  expect(rows[1]?.getAttribute('data-instance-id')).toBe(SMA_INSTANCE_ID);
  expect(rows[2]?.getAttribute('data-layer')).toBe('bars');
});

test('a price pane holding one drawing lists no row for it', () => {
  renderPanel({ scene: sceneOf([PRICE_DRAWING]), indicators: [] });

  const list = listOf(groupOf('Price pane'));
  expect(list.getAttribute('aria-label')).toBe('Drawings and indicators');
  expect(rowsOf(list)).toHaveLength(0);
  expect(screen.queryByText('Trendline')).toBeNull();
});

test('a lone price bars row still takes the list reorder', () => {
  renderPanel({ scene: sceneOf(['bars']), indicators: [] });

  const rows = rowsOf(listOf(groupOf('Price pane')));
  expect(rows.map(rowName)).toEqual(['Price bars']);
  expect(rows[0]?.getAttribute('data-row-index')).toBe('0');
  expect(rows[0]?.getAttribute('draggable')).toBe('true');
});

test('an own pane holding only its indicator labels the list Indicators and gives the row no reorder', () => {
  renderPanel({ scene: sceneOf([]), indicators: [RSI_INDICATOR] });

  const list = listOf(groupOf('Pane 2'));
  expect(list.getAttribute('aria-label')).toBe('Indicators');
  const rows = rowsOf(list);
  expect(rows.map(rowName)).toEqual([RSI_NAME]);
  expect(rows[0]?.getAttribute('data-instance-id')).toBe(RSI_INSTANCE_ID);
  expect(rows[0]?.getAttribute('draggable')).toBeNull();
  expect(rows[0]?.getAttribute('data-row-index')).toBeNull();
});

test('an own pane holding a drawing beside its indicator lists drawings and indicators', () => {
  renderPanel({ scene: sceneOf([OWN_DRAWING]), indicators: [RSI_INDICATOR] });

  const rows = drawingsAndIndicatorsRowsOf('Pane 2');
  expect(rows.map(rowName)).toEqual(['Trendline', RSI_NAME]);
  expect(rows.map((row) => row.getAttribute('data-row-index'))).toEqual(['0', '1']);
  expect(rows.map((row) => row.getAttribute('draggable'))).toEqual(['true', 'true']);
});

test('own pane groups are numbered from the price pane in stacking order', () => {
  renderPanel({ scene: sceneOf([]), indicators: [RSI_INDICATOR, SECOND_RSI_INDICATOR] });

  expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual([
    'Price pane',
    'Pane 2',
    'Pane 3',
  ]);
  expect(rowsOf(listOf(groupOf('Pane 2'))).map(rowName)).toEqual([RSI_NAME]);
  expect(rowsOf(listOf(groupOf('Pane 3'))).map(rowName)).toEqual([SECOND_RSI_NAME]);
  expect(listOf(groupOf('Pane 3')).getAttribute('aria-label')).toBe('Indicators');
});

test('a drawing of a tool the app no longer knows has no row', () => {
  const known = drawingOf({ id: 'known-1', toolId: TRENDLINE_TOOL_ID, zOrder: 100 });
  const retired = drawingOf({ id: 'retired-1', toolId: 'retired-tool', zOrder: 50 });
  renderPanel({ scene: sceneOf([known, retired]), indicators: [] });

  const list = listOf(groupOf('Price pane'));
  const rows = rowsOf(list);
  expect(rows.map(rowName)).toEqual(['Trendline']);
  expect(rows[0]?.getAttribute('data-drawing-id')).toBe('known-1');
  expect(list.querySelector('[data-drawing-id="retired-1"]')).toBeNull();
});

test('locked indicators stay put while drawings and the price bars keep reordering', () => {
  const rig = renderPanel({
    scene: sceneOf([PRICE_DRAWING, 'bars']),
    indicators: [SMA_INDICATOR],
    indicatorsLocked: true,
  });

  const rows = rowsOf(listOf(groupOf('Price pane')));
  expect(rows.map((row) => row.getAttribute('draggable'))).toEqual(['true', 'false', 'true']);
  const stateBefore = rig.settingsRecord.fieldStore.getState().state;
  altArrowDown(rows, 1);
  expect(rig.zOrderCalls).toEqual([]);
  expect(rig.settingsRecord.fieldStore.getState().state).toBe(stateBefore);

  // The drawing and the indicator swap places over the bars, renumbering both heights.
  altArrowDown(rows, 0);
  expect(rig.zOrderCalls).toEqual([[{ ref: { toolId: TRENDLINE_TOOL_ID, drawingId: PRICE_DRAWING_ID }, zOrder: 1 }]]);
  expect(rig.settingsRecord.fieldStore.getState().state?.kept.indicators).toEqual([{ ...SMA_INDICATOR, zOrder: 2 }]);
});

test('an unlocked indicator row drags and moves with Alt+ArrowDown', () => {
  const rig = renderPanel({ scene: sceneOf([PRICE_DRAWING, 'bars']), indicators: [SMA_INDICATOR] });

  const rows = rowsOf(listOf(groupOf('Price pane')));
  expect(rows.map((row) => row.getAttribute('draggable'))).toEqual(['true', 'true', 'true']);
  altArrowDown(rows, 1);

  expect(rig.zOrderCalls).toEqual([[{ ref: { toolId: TRENDLINE_TOOL_ID, drawingId: PRICE_DRAWING_ID }, zOrder: 1 }]]);
  expect(rig.settingsRecord.fieldStore.getState().state?.kept.indicators).toEqual([
    { ...SMA_INDICATOR, belowBars: true, zOrder: -1 },
  ]);
});

test('moving a row in an own pane reorders that pane with its instance id', () => {
  const rig = renderPanel({ scene: sceneOf([OWN_DRAWING]), indicators: [RSI_INDICATOR] });

  const rows = rowsOf(listOf(groupOf('Pane 2')));
  expect(rows.map(rowName)).toEqual(['Trendline', RSI_NAME]);
  altArrowDown(rows, 0);

  expect(rig.zOrderCalls).toEqual([[{ ref: { toolId: TRENDLINE_TOOL_ID, drawingId: OWN_DRAWING_ID }, zOrder: -1 }]]);
});

test('the panel listens to the chart while mounted and unsubscribes on unmount', () => {
  const rig = renderPanel({ scene: sceneOf([PRICE_DRAWING, 'bars']), indicators: [SMA_INDICATOR] });

  expect(rig.subscriptions.layer).toBeGreaterThan(0);
  expect(rig.subscriptions.selection).toBeGreaterThan(0);
  expect(rig.subscriptions.indicator).toBeGreaterThan(0);
  rig.view.unmount();
  expect(rig.subscriptions).toEqual({ layer: 0, selection: 0, indicator: 0 });
});
