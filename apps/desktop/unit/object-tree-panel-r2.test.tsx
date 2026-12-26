// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsScope } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import { resolveChartSettings } from '../src/features/chart/chartSettings/chartSettings';
import { createChartSettingsRecord, type SettingsState } from '../src/features/chart/chartSettings/chartSettingsRecord';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { ObjectTreePanel } from '../src/features/object-tree/ObjectTreePanel';
import type { RowReorder } from '../src/features/object-tree/useLayerReorder';
import { createLockStore, LockContext } from '../src/features/tools/lock/lockSettings';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

/**
 * The indicator row as a probe: the pane hands the row its props, so the row renders which of them arrived and
 * what the reorder it was given drags. A prop the pane leaves out never reaches the props object, while one
 * passed as undefined does, so the probe tells the two apart.
 */
vi.mock('../src/features/object-tree/ObjectTreeIndicatorRow', () => ({
  ObjectTreeIndicatorRow: (props: Readonly<Record<string, unknown>>) => {
    const saved = props.saved as SavedIndicator;
    const reorder = props.reorder as RowReorder | undefined;
    return (
      <li
        className="object-tree-row object-tree-indicator-row"
        data-instance-id={saved.instanceId}
        data-reorder-key={'reorder' in props ? 'present' : 'absent'}
        data-draggable={reorder === undefined ? 'no' : String(reorder.listItemProps.draggable)}
      />
    );
  },
}));

/** The one row of a price pane list holding nothing else, so the list gives it no reorder at all. */
const LONE_PRICE_PANE_ROW: readonly SavedIndicator[] = [{ instanceId: 'sma-lone', definitionId: 'sma', settings: {} }];

/**
 * Two price-pane indicators: the legacy heights of two indicators over the bars are 683 for the first and 341
 * for the second, so the list prints them in that order and reorders each of them at its own index.
 */
const TWO_PRICE_PANE_ROWS: readonly SavedIndicator[] = [
  { instanceId: 'sma-top', definitionId: 'sma', settings: {} },
  { instanceId: 'ema-under', definitionId: 'ema', settings: {} },
];

/** What one probed row rendered: the instance it names, whether a reorder prop arrived, and whether it drags. */
interface ProbedRow {
  readonly instanceId: string | null;
  readonly reorderKey: string | null;
  readonly draggable: string | null;
}

afterEach(cleanup);

/** Mounts the object tree of a chart that draws no layer yet, on the saved indicators `indicators`. */
function renderObjectTree(indicators: readonly SavedIndicator[]): void {
  const workspace = createChartWorkspace();
  const session = createIsolatedBridgeSession({ workspace });
  const record = createChartSettingsRecord();
  const settings = resolveChartSettings([{ indicators }]);
  const state: SettingsState = {
    scopeKey: undefined,
    template: settings,
    kept: settings,
    preview: undefined,
    chosenByUser: false,
  };
  record.fieldStore.setField('state', state);
  const lockStore = createLockStore();
  render(
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={record}>
            <LockContext value={lockStore}>
              <ObjectTreePanel />
            </LockContext>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>,
  );
}

/** The rows the tree printed, in the order it printed them. */
function probedRows(): ProbedRow[] {
  return screen.getAllByRole('listitem').map((row) => ({
    instanceId: row.getAttribute('data-instance-id'),
    reorderKey: row.getAttribute('data-reorder-key'),
    draggable: row.getAttribute('data-draggable'),
  }));
}

test('a list holding one indicator row alone hands it no reorder prop at all', () => {
  renderObjectTree(LONE_PRICE_PANE_ROW);

  expect(probedRows()).toEqual([{ instanceId: 'sma-lone', reorderKey: 'absent', draggable: 'no' }]);
});

test('a list holding two indicator rows hands each the reorder of its own index', () => {
  renderObjectTree(TWO_PRICE_PANE_ROWS);

  expect(probedRows()).toEqual([
    { instanceId: 'sma-top', reorderKey: 'present', draggable: 'true' },
    { instanceId: 'ema-under', reorderKey: 'present', draggable: 'true' },
  ]);
});
