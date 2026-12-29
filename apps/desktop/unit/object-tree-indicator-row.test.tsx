// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { DEFAULT_CHART_SETTINGS, withIndicators } from '../src/features/chart/chartSettings/chartSettings';
import {
  createChartSettingsRecord,
  type ChartSettingsRecord,
} from '../src/features/chart/chartSettings/chartSettingsRecord';
import { ChartSettingsScope } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { IndicatorSettingsProvider } from '../src/features/indicators/IndicatorSettingsProvider';
import { IndicatorActionsMenuProvider } from '../src/features/indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { findChartIndicatorPlugin, type RegisteredChartIndicatorPlugin } from '../src/features/indicators/registry';
import { ObjectTreeIndicatorRow } from '../src/features/object-tree/ObjectTreeIndicatorRow';
import { useLayerReorder } from '../src/features/object-tree/useLayerReorder';
import { SideDrawerProvider } from '../src/features/side-drawers/SideDrawerProvider';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { installChartPage, mountChartController, type ChartPage } from './helpers/chartPage';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

/** The instance id the row carries into the chart's selection and into the chart settings. */
const SMA_INSTANCE_ID = 'sma-1';

/** The registry's SMA plugin, which the row is drawn with whichever place the registry lists it in. */
const FOUND_SMA_PLUGIN = findChartIndicatorPlugin('sma');
if (FOUND_SMA_PLUGIN === undefined) {
  throw new Error('sma indicator plugin must be registered');
}
const SMA_PLUGIN: RegisteredChartIndicatorPlugin = FOUND_SMA_PLUGIN;

/** The saved entry every case renders: an SMA whose settings leave the definition's defaults. */
const SAVED_SMA: SavedIndicator = { instanceId: SMA_INSTANCE_ID, definitionId: 'sma', settings: {} };

/** The same entry hidden by the row's eye button, which stores the flag and nothing else. */
const HIDDEN_SMA: SavedIndicator = { ...SAVED_SMA, hidden: true };

/** The row under test stands in the middle of the three rows the reordering of its list holds. */
const ROW_INDEX = 1;
const ROW_COUNT = 3;

/** The name the legend gives the fixture SMA: its short title and the two inputs its defaults resolve to. */
const SMA_NAME = 'SMA 9 close';

/** One name the legend gives the fixture, for the settings the entry stores. */
interface NameCase {
  readonly stored: string;
  readonly settings: SettingValues;
  readonly expected: string;
}

const NAME_CASES: readonly NameCase[] = [
  { stored: 'nothing', settings: {}, expected: SMA_NAME },
  { stored: 'a length and a source', settings: { length: 20, source: 'high' }, expected: 'SMA 20 high' },
];

/** What the mounted row reports back: the keys that reached its list and the moves its reordering made. */
interface TreeProbe {
  readonly bubbledKeys: string[];
  readonly moves: Array<[number, number]>;
}

/** The page, workspace, session and settings record one case draws the row on. */
let page: ChartPage;
let workspace: ChartWorkspace;
let session: BridgeSession;
let settings: ChartSettingsRecord;

beforeEach(() => {
  page = installChartPage();
  workspace = createChartWorkspace();
  session = createIsolatedBridgeSession({ workspace });
  settings = createChartSettingsRecord();
});

afterEach(() => {
  cleanup();
  page.restore();
});

/** Puts the saved indicators the chart is drawn with into the chart settings the row's commands edit. */
function seedIndicators(saved: readonly SavedIndicator[]): void {
  settings.fieldStore.setters.setState({
    scopeKey: undefined,
    template: DEFAULT_CHART_SETTINGS,
    kept: withIndicators(DEFAULT_CHART_SETTINGS, saved),
    preview: undefined,
    chosenByUser: false,
  });
}

/** The indicators the chart settings keep now, which every row command writes. */
function keptIndicators(): readonly SavedIndicator[] {
  return settings.fieldStore.getState().state?.kept.indicators ?? [];
}

/** Puts a real chart controller on the workspace, as the chart pane does once it mounts. */
function mountChart(): ChartController {
  const chart = mountChartController(page);
  workspace.chart.current = chart;
  return chart;
}

/** The providers the object tree is drawn in, on the one workspace, session and settings record of a case. */
function TreeProviders({ children }: { readonly children: ReactNode }) {
  return (
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={settings}>
            <SideDrawerProvider>
              <IndicatorSettingsProvider>
                <IndicatorActionsMenuProvider>{children}</IndicatorActionsMenuProvider>
              </IndicatorSettingsProvider>
            </SideDrawerProvider>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>
  );
}

interface TreeListProps {
  readonly saved: SavedIndicator;
  /** Whether the row takes part in the list's reordering, as the price pane's rows do. */
  readonly reorderable: boolean;
  readonly probe: TreeProbe;
}

/** The tree's list around the one row under test; the reordering is the real one, so its keys move the row. */
function TreeList({ saved, reorderable, probe }: TreeListProps) {
  const { forRow, listRef } = useLayerReorder(ROW_COUNT, (fromIndex, toIndex) => {
    probe.moves.push([fromIndex, toIndex]);
  });
  return (
    <ul
      ref={listRef}
      onKeyDown={(event) => {
        probe.bubbledKeys.push(event.key);
      }}
    >
      <ObjectTreeIndicatorRow saved={saved} plugin={SMA_PLUGIN} reorder={reorderable ? forRow(ROW_INDEX) : undefined} />
    </ul>
  );
}

interface RenderRowOptions {
  /** The saved entry the row shows; the fixture SMA while undefined. */
  readonly saved?: SavedIndicator;
  /** Whether the row takes part in the list's reordering. */
  readonly reorderable?: boolean;
}

/** Mounts one indicator row with the entry it shows already saved in the chart settings. */
function renderRow(options: RenderRowOptions = {}): TreeProbe {
  const probe: TreeProbe = { bubbledKeys: [], moves: [] };
  const saved = options.saved ?? SAVED_SMA;
  seedIndicators([saved]);
  render(
    <TreeProviders>
      <TreeList saved={saved} reorderable={options.reorderable ?? false} probe={probe} />
    </TreeProviders>,
  );
  return probe;
}

/** The row's name button, which the row is named by and which carries the selection mark. */
function nameButton(): HTMLElement {
  return screen.getByRole('button', { name: SMA_NAME });
}

/** The row itself, which carries the instance id and the marks. */
function rowElement(): HTMLElement {
  return screen.getByRole('listitem');
}

/** The marker the indicator actions menu hangs from, which names the point the row opened it at. */
function actionsMenuAnchor(): HTMLElement {
  const anchor = document.querySelector<HTMLElement>('.indicator-actions-menu-anchor');
  if (anchor === null) {
    throw new Error('The indicator actions menu is not open.');
  }
  return anchor;
}

/**
 * Runs `press` and answers what the page reports as an error while it runs: a handler that throws reaches the
 * caller of the dispatch neither through React nor through the simulated page.
 */
function errorsReportedBy(press: () => void): readonly string[] {
  const reported: string[] = [];
  const onError = (event: ErrorEvent): void => {
    event.preventDefault();
    reported.push(event.message);
  };
  const consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    reported.push(args.map((arg) => String(arg)).join(' '));
  });
  window.addEventListener('error', onError);
  try {
    press();
  } finally {
    window.removeEventListener('error', onError);
    consoleError.mockRestore();
  }
  return reported;
}

/** Counts the chart selection's subscriptions and the ones the row has stopped again. */
function countSelectionSubscriptions(chart: ChartController): { subscribes: number; stops: number } {
  const counts = { subscribes: 0, stops: 0 };
  const selection = chart.indicatorSelection;
  const subscribe = selection.subscribe.bind(selection);
  vi.spyOn(selection, 'subscribe').mockImplementation((listener) => {
    counts.subscribes += 1;
    const stop = subscribe(listener);
    return () => {
      counts.stops += 1;
      stop();
    };
  });
  return counts;
}

for (const nameCase of NAME_CASES) {
  test(`a row names its indicator as the legend does with ${nameCase.stored} stored`, () => {
    renderRow({ saved: { ...SAVED_SMA, settings: nameCase.settings } });

    expect(screen.getByTitle(nameCase.expected).textContent).toBe(nameCase.expected);
    expect(screen.getByRole('button', { name: nameCase.expected }).className).toBe('object-tree-row-name');
  });
}

test('a shown indicator offers to hide it and carries neither the hidden nor the selected mark', () => {
  renderRow();

  const row = rowElement();
  expect(row.className).toBe('object-tree-row object-tree-indicator-row');
  expect(row.getAttribute('data-instance-id')).toBe(SMA_INSTANCE_ID);
  expect(row.hasAttribute('data-hidden')).toBe(false);
  expect(row.hasAttribute('data-selected')).toBe(false);

  expect(nameButton().hasAttribute('aria-current')).toBe(false);
  expect(screen.getByRole('button', { name: 'Indicator settings' }).className).toBe('object-tree-row-action');
  expect(screen.getByRole('button', { name: 'Hide indicator' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('button', { name: 'Remove indicator' }).className).toBe('object-tree-row-action');
});

test('a hidden indicator carries the hidden mark and offers to show it', () => {
  renderRow({ saved: HIDDEN_SMA });

  expect(rowElement().getAttribute('data-hidden')).toBe('true');
  expect(screen.getByRole('button', { name: 'Show indicator' }).getAttribute('aria-pressed')).toBe('true');
});

test('a click on the name selects the indicator on the chart and marks the row selected', () => {
  const chart = mountChart();
  renderRow();
  expect(chart.indicatorSelection.selected()).toBeNull();
  expect(rowElement().hasAttribute('data-selected')).toBe(false);

  fireEvent.click(nameButton());

  expect(chart.indicatorSelection.selected()).toBe(SMA_INSTANCE_ID);
  expect(rowElement().getAttribute('data-selected')).toBe('true');
  expect(nameButton().getAttribute('aria-current')).toBe('true');
});

test('the row follows the chart selection the chart pane makes elsewhere', () => {
  const chart = mountChart();
  chart.indicatorSelection.select('sma-2');
  renderRow();
  expect(rowElement().hasAttribute('data-selected')).toBe(false);

  act(() => chart.indicatorSelection.select(SMA_INSTANCE_ID));
  expect(rowElement().getAttribute('data-selected')).toBe('true');

  act(() => chart.indicatorSelection.select('sma-2'));
  expect(rowElement().hasAttribute('data-selected')).toBe(false);
});

test('the row listens to the chart selection and stops listening when it unmounts', () => {
  const chart = mountChart();
  const counts = countSelectionSubscriptions(chart);

  renderRow();
  cleanup();

  expect(counts.subscribes).toBeGreaterThan(0);
  expect(counts.stops).toBe(counts.subscribes);
});

test('a row with no chart on the workspace reads no selection and reports no error from its name', () => {
  renderRow();

  expect(rowElement().hasAttribute('data-selected')).toBe(false);
  expect(errorsReportedBy(() => fireEvent.click(nameButton()))).toEqual([]);
});

test('a key that is not Delete or Backspace moves the row through its reordering', () => {
  const probe = renderRow({ reorderable: true });

  fireEvent.keyDown(nameButton(), { key: 'ArrowDown', altKey: true });

  expect(probe.moves).toEqual([[ROW_INDEX, ROW_INDEX + 1]]);
  expect(probe.bubbledKeys).toEqual(['ArrowDown']);
  expect(keptIndicators()).toEqual([SAVED_SMA]);
});

test('a row outside any reordering ignores a key that is not Delete or Backspace', () => {
  renderRow();

  const reported = errorsReportedBy(() => fireEvent.keyDown(nameButton(), { key: 'ArrowDown', altKey: true }));

  expect(reported).toEqual([]);
  expect(keptIndicators()).toEqual([SAVED_SMA]);
});

for (const key of ['Delete', 'Backspace']) {
  test(`${key} on the name detaches the indicator and keeps the key out of the list`, () => {
    const probe = renderRow({ reorderable: true });

    const handled = fireEvent.keyDown(nameButton(), { key });

    expect(handled).toBe(false);
    expect(keptIndicators()).toEqual([]);
    expect(probe.moves).toEqual([]);
    expect(probe.bubbledKeys).toEqual([]);
  });
}

/** One way the row opens the settings dialog of its indicator. */
interface SettingsOpener {
  readonly name: string;
  readonly open: () => void;
}

/** The two ways the row opens the settings of the indicator it names. */
const SETTINGS_OPENERS: readonly SettingsOpener[] = [
  { name: 'a double click on the name', open: () => fireEvent.doubleClick(nameButton()) },
  {
    name: 'a click on the settings button',
    open: () => fireEvent.click(screen.getByRole('button', { name: 'Indicator settings' })),
  },
];

for (const opener of SETTINGS_OPENERS) {
  test(`the settings dialog of the indicator opens on ${opener.name}`, () => {
    renderRow();
    expect(screen.queryByRole('dialog')).toBeNull();

    opener.open();

    const dialog = screen.getByRole('dialog', { name: 'Moving Average Simple settings' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });
}

test('the remove button detaches the indicator from the chart settings', () => {
  renderRow();

  fireEvent.click(screen.getByRole('button', { name: 'Remove indicator' }));

  expect(keptIndicators()).toEqual([]);
});

test('the visibility button hides a shown indicator', () => {
  renderRow();

  fireEvent.click(screen.getByRole('button', { name: 'Hide indicator' }));

  expect(keptIndicators()).toEqual([HIDDEN_SMA]);
});

test('the visibility button shows a hidden indicator again', () => {
  renderRow({ saved: HIDDEN_SMA });

  fireEvent.click(screen.getByRole('button', { name: 'Show indicator' }));

  expect(keptIndicators()).toEqual([SAVED_SMA]);
});

test('a right press on the row opens the indicator actions menu at the pointer', () => {
  renderRow();

  const handled = fireEvent.contextMenu(rowElement(), { clientX: 120, clientY: 90 });

  expect(handled).toBe(false);
  expect(actionsMenuAnchor().style.left).toBe('120px');
  expect(actionsMenuAnchor().style.top).toBe('90px');
  expect(screen.getByRole('menuitem', { name: 'Hide' })).toBeTruthy();
  // The tree's own rows already sit in the drawer, so their menu offers no way to it.
  expect(screen.queryByRole('menuitem', { name: 'Object tree' })).toBeNull();
});

test('Escape closes the actions menu and gives the focus back to the row name', () => {
  renderRow();
  const name = nameButton();
  fireEvent.contextMenu(rowElement(), { clientX: 120, clientY: 90 });

  fireEvent.keyDown(screen.getByRole('menu', { name: 'Indicator actions' }), { key: 'Escape' });

  expect(screen.queryByRole('menu', { name: 'Indicator actions' })).toBeNull();
  expect(document.activeElement).toBe(name);
});

test('a row of a reorderable list spreads the drag attributes and its place in the list', () => {
  renderRow({ reorderable: true });

  const row = rowElement();
  expect(row.getAttribute('draggable')).toBe('true');
  expect(row.getAttribute('data-row-index')).toBe(String(ROW_INDEX));
  expect(row.hasAttribute('data-dragging')).toBe(false);
  expect(row.hasAttribute('data-drop-edge')).toBe(false);
});
