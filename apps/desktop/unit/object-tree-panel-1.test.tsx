// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsScope } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import { DEFAULT_CHART_SETTINGS, withIndicators } from '../src/features/chart/chartSettings/chartSettings';
import {
  createChartSettingsRecord,
  type ChartSettingsRecord,
  type SettingsState,
} from '../src/features/chart/chartSettings/chartSettingsRecord';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import { ChartDrawings } from '../src/features/chart/engine/drawings/chartDrawings';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../src/features/chart/engine/drawings/drawingRecord';
import type { DrawingStackEntry, DrawingZOrder } from '../src/features/chart/engine/drawings/drawingStack';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { IndicatorSettingsProvider } from '../src/features/indicators/IndicatorSettingsProvider';
import { IndicatorActionsMenuProvider } from '../src/features/indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { ObjectTreePanel } from '../src/features/object-tree/ObjectTreePanel';
import { DrawingSettingsProvider } from '../src/features/tools/drawingSettings/DrawingSettingsProvider';
import { createLockStore, LockContext, type LockSettingsStore } from '../src/features/tools/lock/lockSettings';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { onlyDrawingCommands } from './helpers/chartDrawingCommands';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

/** The id both fixture drawings carry, so only the tool half of a drawing's id tells them apart. */
const SHARED_DRAWING_ID = 'shared';

/** The labels the pane groups of the fixture chart carry, the price pane first. */
const PANE_GROUP_LABELS = ['Price pane', 'Pane 2', 'Pane 3'];

/** The bars marker of the chart's one stacking order, which the price pane's list always holds. */
const BARS_MARKER: DrawingStackEntry = { kind: 'bars' };

/** The indicator selection of a chart that has none selected: it reads null and reports nothing. */
const NO_INDICATOR_SELECTION = {
  select: () => undefined,
  subscribe: () => () => undefined,
  selected: () => null,
};

afterEach(cleanup);

/** One saved indicator that draws in the price pane, at the height it paints at in the pane's shared order. */
function pricePaneIndicator(instanceId: string, zOrder: number): SavedIndicator {
  return { instanceId, definitionId: 'sma', settings: {}, zOrder };
}

/** One saved indicator that draws in a pane of its own: volume comes with one. */
function ownPaneIndicator(instanceId: string): SavedIndicator {
  return { instanceId, definitionId: 'volume', settings: {} };
}

/** One drawing at the height it paints at, on the price pane unless `paneId` names an own pane. */
function drawingRecord(toolId: string, id: string, zOrder: number, paneId?: string): ChartDrawingRecord {
  const pane = paneId === undefined ? {} : { paneId };
  return {
    id,
    toolId,
    locked: false,
    visible: true,
    belowBars: zOrder < 0,
    zOrder,
    timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
    settings: {},
    points: [{ timeMs: null, price: '1.085' }],
    ...pane,
  };
}

/** The chart's stacking order for a set of drawings: their refs, with the bars marker a pane list stands around. */
function stackOf(records: readonly ChartDrawingRecord[]): DrawingStackEntry[] {
  const entries = records.map((record): DrawingStackEntry => ({
    kind: 'drawing',
    ref: { toolId: record.toolId, drawingId: record.id },
  }));
  return [...entries, BARS_MARKER];
}

/** The records with the heights the tree wrote stamped on them, as the chart's tool set stamps them. */
function withHeights(records: readonly ChartDrawingRecord[], heights: readonly DrawingZOrder[]): ChartDrawingRecord[] {
  return records.map((record) => {
    const height = heights.find(({ ref }) => ref.toolId === record.toolId && ref.drawingId === record.id);
    return height === undefined ? record : { ...record, zOrder: height.zOrder, belowBars: height.zOrder < 0 };
  });
}

/** The chart the tree reads: its drawings, and an indicator selection that holds nothing. */
function chartOf(drawings: ChartDrawings): ChartController {
  return { drawings, indicatorSelection: NO_INDICATOR_SELECTION } as unknown as ChartController;
}

/** The chart's drawings as the tree reads them: the records a test drives, and the heights a row move writes. */
interface DrawingsFixture {
  readonly drawings: ChartDrawings;
  setRecords(records: readonly ChartDrawingRecord[]): void;
  select(selection: ChartDrawingSelection | null): void;
}

function createDrawingsFixture(initial: readonly ChartDrawingRecord[]): DrawingsFixture {
  let records = [...initial];
  let selected: ChartDrawingSelection | null = null;
  // The tree lists, selects and moves drawings; every other command is left out, so a call to one fails the test.
  const commands = onlyDrawingCommands({
    selectedDrawing: () => selected,
    exportDrawings: () => [...records],
    drawingStack: () => stackOf(records),
    replaceDrawings: () => undefined,
    setDrawingZOrders: (heights) => {
      records = withHeights(records, heights);
      drawings.drawingsReplaced();
    },
  });
  const drawings = new ChartDrawings(commands, () => undefined);
  return {
    drawings,
    setRecords: (next) => {
      records = [...next];
      drawings.replaceRecords(next);
    },
    select: (selection) => {
      // The tool set holds the selection it reports, and the tree reads it back from there.
      selected = selection;
      drawings.selectionChanged(selection);
    },
  };
}

/** The storage one rig keeps its lock settings in: nothing another test saved reaches it. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

/** The settings one chart record holds for the tree, read with no scope so nothing is ever saved. */
function settingsOf(record: ChartSettingsRecord): SettingsState {
  const state = record.fieldStore.getState().state;
  if (state === undefined) {
    throw new Error('The panel rig holds no settings state');
  }
  return state;
}

interface PanelProvidersProps {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly settingsRecord: ChartSettingsRecord;
  readonly lockStore: LockSettingsStore;
  readonly children: ReactNode;
}

/** The providers the object tree stands under in the app: one chart, its settings, its lock and its dialogs. */
function PanelProviders({ workspace, session, settingsRecord, lockStore, children }: PanelProvidersProps) {
  return (
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={settingsRecord}>
            <LockContext value={lockStore}>
              <IndicatorSettingsProvider>
                <IndicatorActionsMenuProvider>
                  <DrawingSettingsProvider>{children}</DrawingSettingsProvider>
                </IndicatorActionsMenuProvider>
              </IndicatorSettingsProvider>
            </LockContext>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>
  );
}

interface PanelOptions {
  readonly records?: readonly ChartDrawingRecord[];
  readonly indicators?: readonly SavedIndicator[];
  readonly indicatorsLocked?: boolean;
}

/** The tree a test has mounted, and the chart state it may change while the tree stands. */
interface PanelRig {
  setRecords(records: readonly ChartDrawingRecord[]): void;
  setIndicators(indicators: readonly SavedIndicator[]): void;
  select(selection: ChartDrawingSelection | null): void;
}

function renderPanel(options: PanelOptions = {}): PanelRig {
  const drawings = createDrawingsFixture(options.records ?? []);
  const workspace = createChartWorkspace();
  workspace.chart.current = chartOf(drawings.drawings);
  const session = createIsolatedBridgeSession({ workspace });
  const settingsRecord = createChartSettingsRecord();
  settingsRecord.fieldStore.setField('state', {
    scopeKey: undefined,
    template: DEFAULT_CHART_SETTINGS,
    kept: withIndicators(DEFAULT_CHART_SETTINGS, options.indicators ?? []),
    preview: undefined,
    chosenByUser: false,
  });
  const lockStore = createLockStore(memoryStorage());
  if (options.indicatorsLocked === true) {
    lockStore.getState().chooseMode('indicators');
  }
  const providers = { workspace, session, settingsRecord, lockStore };
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <PanelProviders {...providers}>{children}</PanelProviders>
  );
  render(<ObjectTreePanel />, { wrapper });
  return {
    setRecords: (next) => {
      act(() => {
        drawings.setRecords(next);
      });
    },
    setIndicators: (next) => {
      const state = settingsOf(settingsRecord);
      act(() => {
        settingsRecord.fieldStore.setField('state', { ...state, kept: withIndicators(state.kept, next) });
      });
    },
    select: (selection) => {
      act(() => {
        drawings.select(selection);
      });
    },
  };
}

/** The labels the pane groups of the tree carry, top to bottom. */
function paneGroupLabels(): (string | null)[] {
  return [...document.querySelectorAll('.object-tree-pane-group')].map((group) => group.getAttribute('aria-label'));
}

/** The list of rows one pane group holds, by the name the group carries for a screen reader. */
function listOf(groupName: string): HTMLUListElement {
  const list = screen.getByRole('group', { name: groupName }).querySelector('ul');
  if (list === null) {
    throw new Error(`The group ${groupName} holds no list of rows`);
  }
  return list;
}

/** What one row of a list is, as the attributes the row carries name it. */
function rowIdentity(row: Element): string {
  const drawingId = row.getAttribute('data-drawing-id');
  if (drawingId !== null) {
    return `drawing:${drawingId}`;
  }
  const instanceId = row.getAttribute('data-instance-id');
  if (instanceId !== null) {
    return `indicator:${instanceId}`;
  }
  return `layer:${row.getAttribute('data-layer') ?? ''}`;
}

/** The rows of one list, topmost first, as the attributes they carry name them. */
function rowIdentities(list: HTMLUListElement): string[] {
  return [...list.children].map(rowIdentity);
}

/** The one row the tree holds for one drawing, bars row or indicator, as the node the page paints. */
function rowOf(identity: string): Element {
  const rows = [...document.querySelectorAll('.object-tree-row')];
  const row = rows.find((candidate) => rowIdentity(candidate) === identity);
  if (row === undefined) {
    throw new Error(`The tree holds no row for ${identity}`);
  }
  return row;
}

/** The name button of one row, which the arrows move the row from. */
function nameButtonOf(identity: string): HTMLButtonElement {
  const button = rowOf(identity).querySelector<HTMLButtonElement>('button.object-tree-row-name');
  if (button === null) {
    throw new Error(`The row ${identity} has no name button`);
  }
  return button;
}

/** The labels of the drawing rows the tree marks selected, topmost first. */
function selectedRowLabels(): string[] {
  const rows = [...document.querySelectorAll('.object-tree-row[data-selected="true"]')];
  return rows.map((row) => row.querySelector('.object-tree-row-label')?.textContent ?? '');
}

test('the tree names every pane group and every row list it stacks', () => {
  renderPanel({
    records: [drawingRecord('trendline', 'price-line', 2), drawingRecord('trendline', 'pane-line', 1, 'vol-2')],
    indicators: [pricePaneIndicator('sma-1', 1), ownPaneIndicator('vol-1'), ownPaneIndicator('vol-2')],
  });

  expect(paneGroupLabels()).toEqual(PANE_GROUP_LABELS);
  expect(listOf('Price pane').getAttribute('aria-label')).toBe('Drawings and indicators');
  // The first own pane holds its indicator alone, so its list names only what stands in it.
  expect(listOf('Pane 2').getAttribute('aria-label')).toBe('Indicators');
  expect(listOf('Pane 3').getAttribute('aria-label')).toBe('Drawings and indicators');
});

test('the price pane lists its drawings, its indicators and its bars topmost first, each of them reordering', () => {
  renderPanel({
    records: [drawingRecord('trendline', 'price-line', 3)],
    indicators: [pricePaneIndicator('sma-1', 2)],
  });
  const list = listOf('Price pane');

  expect(rowIdentities(list)).toEqual(['drawing:price-line', 'indicator:sma-1', 'layer:bars']);
  expect([...list.children].map((row) => row.getAttribute('data-row-index'))).toEqual(['0', '1', '2']);
});

interface SelectionCase {
  readonly name: string;
  readonly selection: ChartDrawingSelection | null;
  /** The labels of the drawing rows the tree marks selected, topmost first. */
  readonly selected: readonly string[];
}

/** Both drawings carry the shared id, so only the tool the selection names can pick one of them. */
const SELECTION_CASES: readonly SelectionCase[] = [
  { name: 'nothing is selected', selection: null, selected: [] },
  {
    name: 'the trendline is selected',
    selection: { toolId: 'trendline', drawingId: SHARED_DRAWING_ID, locked: false, visible: true },
    selected: ['Trendline'],
  },
  {
    name: 'the rectangle is selected under the same drawing id',
    selection: { toolId: 'rectangle', drawingId: SHARED_DRAWING_ID, locked: false, visible: true },
    selected: ['Rectangle'],
  },
  {
    name: 'the selection names another drawing',
    selection: { toolId: 'trendline', drawingId: 'other', locked: false, visible: true },
    selected: [],
  },
];

for (const selectionCase of SELECTION_CASES) {
  test(`the tree marks the rows of the selected drawing when ${selectionCase.name}`, () => {
    const rig = renderPanel({
      records: [drawingRecord('trendline', SHARED_DRAWING_ID, 2), drawingRecord('rectangle', SHARED_DRAWING_ID, 1)],
    });

    rig.select(selectionCase.selection);

    expect(selectedRowLabels()).toEqual(selectionCase.selected);
  });
}

interface LoneRowCase {
  readonly name: string;
  readonly indicators: readonly SavedIndicator[];
  readonly group: string;
  readonly row: string;
  /** Whether the lone row of that pane still reorders. */
  readonly reorders: boolean;
}

/** A list of one row hands it no reorder, except the price pane's, whose lone row is its bars. */
const LONE_ROW_CASES: readonly LoneRowCase[] = [
  { name: "the price pane's bars", indicators: [], group: 'Price pane', row: 'layer:bars', reorders: true },
  {
    name: "an own pane's indicator",
    indicators: [ownPaneIndicator('vol-1')],
    group: 'Pane 2',
    row: 'indicator:vol-1',
    reorders: false,
  },
];

for (const loneRow of LONE_ROW_CASES) {
  test(`the tree gives a pane's lone row a reorder only for ${loneRow.name}`, () => {
    renderPanel({ indicators: loneRow.indicators });

    expect(rowIdentities(listOf(loneRow.group))).toEqual([loneRow.row]);
    expect(rowOf(loneRow.row).getAttribute('data-row-index')).toBe(loneRow.reorders ? '0' : null);
  });
}

interface LockCase {
  readonly name: string;
  readonly indicatorsLocked: boolean;
  /** The rows the price pane lists once Alt+ArrowDown moved its indicator past the bars, or failed to. */
  readonly afterIndicator: readonly string[];
  /** The rows it lists once Alt+ArrowDown then moved its drawing one place down. */
  readonly afterDrawing: readonly string[];
}

const LOCK_CASES: readonly LockCase[] = [
  {
    name: 'off',
    indicatorsLocked: false,
    afterIndicator: ['drawing:price-line', 'layer:bars', 'indicator:sma-1'],
    afterDrawing: ['layer:bars', 'drawing:price-line', 'indicator:sma-1'],
  },
  {
    name: 'on',
    indicatorsLocked: true,
    afterIndicator: ['drawing:price-line', 'indicator:sma-1', 'layer:bars'],
    afterDrawing: ['indicator:sma-1', 'drawing:price-line', 'layer:bars'],
  },
];

for (const lockCase of LOCK_CASES) {
  test(`Alt+Arrow moves the price pane's rows with the indicators lock ${lockCase.name}`, () => {
    renderPanel({
      records: [drawingRecord('trendline', 'price-line', 3)],
      indicators: [pricePaneIndicator('sma-1', 1)],
      indicatorsLocked: lockCase.indicatorsLocked,
    });

    // The lock holds the indicator row in place and leaves the drawing row moving as it did.
    fireEvent.keyDown(nameButtonOf('indicator:sma-1'), { key: 'ArrowDown', altKey: true });
    expect(rowIdentities(listOf('Price pane'))).toEqual(lockCase.afterIndicator);

    fireEvent.keyDown(nameButtonOf('drawing:price-line'), { key: 'ArrowDown', altKey: true });
    expect(rowIdentities(listOf('Price pane'))).toEqual(lockCase.afterDrawing);
  });
}

test('two drawing rows keep their own node when their heights swap them', () => {
  const rig = renderPanel({
    records: [drawingRecord('trendline', 'a', 3), drawingRecord('trendline', 'b', 2)],
  });
  const movedRow = rowOf('drawing:a');

  rig.setRecords([drawingRecord('trendline', 'a', 2), drawingRecord('trendline', 'b', 3)]);

  expect(rowIdentities(listOf('Price pane'))).toEqual(['drawing:b', 'drawing:a', 'layer:bars']);
  expect(rowOf('drawing:a')).toBe(movedRow);
});

test('two indicator rows keep their own node when their heights swap them', () => {
  const rig = renderPanel({ indicators: [pricePaneIndicator('sma-1', 3), pricePaneIndicator('sma-2', 2)] });
  const movedRow = rowOf('indicator:sma-1');

  rig.setIndicators([pricePaneIndicator('sma-1', 2), pricePaneIndicator('sma-2', 3)]);

  expect(rowIdentities(listOf('Price pane'))).toEqual(['indicator:sma-2', 'indicator:sma-1', 'layer:bars']);
  expect(rowOf('indicator:sma-1')).toBe(movedRow);
});
