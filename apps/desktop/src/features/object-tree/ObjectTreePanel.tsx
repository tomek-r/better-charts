import type { ReactNode } from 'react';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../chart/engine/drawings/drawingRecord';
import { useChartSettings } from '../chart/chartSettings/ChartSettingsProvider';
import { findChartToolPlugin } from '../tools/registry';
import { useDrawingSelection } from '../tools/drawingToolbar/useDrawingSelection';
import { useLock } from '../tools/lock/lockSettings';
import { ObjectTreeBarsRow } from './ObjectTreeBarsRow';
import { ObjectTreeIndicatorRow } from './ObjectTreeIndicatorRow';
import { ObjectTreeRow } from './ObjectTreeRow';
import { objectTreeIndicatorPanes } from './objectTreeIndicatorEntries';
import { indicatorPaneRows, pricePaneRows, type PricePaneRow } from './pricePaneRows';
import { useLayerList } from './useLayerList';
import { useLayerReorder, type RowReorder } from './useLayerReorder';
import { useMovePricePaneRow } from './useMovePricePaneRow';

/** The label of the group holding the price pane's rows: the drawings, the price bars and its indicators. */
const PRICE_PANE_GROUP_LABEL = 'Price pane';

/**
 * The label of a pane's list that holds the drawings and the indicators of that pane, the price pane's own list
 * among them: every row paints over the ones under it, and the price pane's bars row marks where the candles stand
 * among them.
 */
const DRAWINGS_AND_INDICATORS_LABEL = 'Drawings and indicators';

/** The label of an own pane's list while the row of the indicator that draws there stands alone in it. */
const INDICATORS_LABEL = 'Indicators';

/** The label of a group's pane, numbered from the price pane as pane 1: 'Pane 2', 'Pane 3' and so on. */
function paneGroupLabel(paneNumber: number): string {
  return `Pane ${paneNumber}`;
}

/**
 * One group of object tree rows, as the chart stacks its panes. Like TradingView's object tree it shows no
 * heading: only a divider sets it apart from the group above, and its label names it to a screen reader.
 */
function ObjectTreePaneGroup({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="object-tree-pane-group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** Whether the chart holds this row's drawing: ids repeat across tools, so both halves must match. */
function isRecordSelected(selection: ChartDrawingSelection | null, record: ChartDrawingRecord): boolean {
  return selection !== null && selection.toolId === record.toolId && selection.drawingId === record.id;
}

/** The React key of one row: a drawing by tool and id, the bars by their layer kind, an indicator by instance id. */
function rowKey(row: PricePaneRow): string {
  if (row.kind !== 'layer') {
    return `indicator:${row.indicator.saved.instanceId}`;
  }
  const { layer } = row;
  return layer.kind === 'drawing' ? `${layer.record.toolId}:${layer.record.id}` : layer.kind;
}

/** The reorder prop of a row, left out when the row takes none so that no optional prop receives undefined. */
function reorderProps(reorder: RowReorder | undefined): { readonly reorder?: RowReorder } {
  return reorder === undefined ? {} : { reorder };
}

/** Whether a row is the price bars: the one row a pane still reorders while it stands alone in its list. */
function isBarsRow(row: PricePaneRow): boolean {
  return row.kind === 'layer' && row.layer.kind === 'bars';
}

/** Whether a row belongs to an indicator: the rows the lock's indicators switch holds in place. */
function isIndicatorRow(row: PricePaneRow): boolean {
  return row.kind !== 'layer';
}

/** The rows a list holds in place: every indicator row of it while indicators are locked, and none otherwise. */
function lockedRowIndices(rows: readonly PricePaneRow[], indicatorsLocked: boolean): ReadonlySet<number> {
  const locked = new Set<number>();
  if (!indicatorsLocked) {
    return locked;
  }
  rows.forEach((row, rowIndex) => {
    if (isIndicatorRow(row)) {
      locked.add(rowIndex);
    }
  });
  return locked;
}

interface ObjectTreePaneRowProps {
  readonly row: PricePaneRow;
  readonly selected: ChartDrawingSelection | null;
  readonly reorder?: RowReorder;
}

/** One row of a pane: a drawing of any tool, the price bars, or the indicator the pane draws. */
function ObjectTreePaneRow({ row, selected, reorder }: ObjectTreePaneRowProps) {
  if (row.kind !== 'layer') {
    const { saved, plugin } = row.indicator;
    return <ObjectTreeIndicatorRow saved={saved} plugin={plugin} {...reorderProps(reorder)} />;
  }
  // A layer row stands only in a list that reorders its rows: the price pane's or an own pane holding a drawing.
  if (reorder === undefined) {
    return null;
  }
  const { layer } = row;
  if (layer.kind === 'bars') {
    return <ObjectTreeBarsRow reorder={reorder} />;
  }
  const plugin = findChartToolPlugin(layer.record.toolId);
  if (plugin === undefined) {
    return null;
  }
  return (
    <ObjectTreeRow
      record={layer.record}
      plugin={plugin}
      selected={isRecordSelected(selected, layer.record)}
      reorder={reorder}
    />
  );
}

interface ObjectTreePaneListProps {
  readonly rows: readonly PricePaneRow[];
  readonly label: string;
  readonly moveRow: (fromIndex: number, toIndex: number) => void;
}

/**
 * One pane's list of rows, shared by the price pane and every own pane: it reorders the rows within their pane
 * and gives the drawing rows the chart's drawing selection to read. While indicators are locked an indicator
 * row stays where it is — no drag and no Alt+Arrow moves it — while the drawing rows and the bars row still
 * move. A list of one row gives that row no reorder, except the price pane's, whose bars row reorders also when
 * it stands alone.
 */
function ObjectTreePaneList({ rows, label, moveRow }: ObjectTreePaneListProps) {
  const selection = useDrawingSelection();
  const { indicatorsLocked } = useLock();
  const { forRow, listRef } = useLayerReorder(rows.length, moveRow, lockedRowIndices(rows, indicatorsLocked));
  return (
    /* The list takes focus itself when a removal leaves no row to hand it to, so it always renders. */
    <ul ref={listRef} className="object-tree-list" aria-label={label} tabIndex={-1}>
      {rows.map((row, rowIndex) => {
        const reorder = rows.length > 1 || isBarsRow(row) ? forRow(rowIndex) : undefined;
        return <ObjectTreePaneRow key={rowKey(row)} row={row} selected={selection} {...reorderProps(reorder)} />;
      })}
    </ul>
  );
}

/** The price pane counts as pane 1, and the chart stacks a new own pane under the ones already there. */
const FIRST_OWN_PANE = 2;

interface ObjectTreeOwnPaneProps {
  readonly instanceId: string;
  readonly label: string;
}

/**
 * One own pane of the chart, as the chart stacks it under the price pane: the row of the indicator whose pane it
 * is and the drawings that pane holds, in one list ordered by the height each of them paints at.
 */
function ObjectTreeOwnPane({ instanceId, label }: ObjectTreeOwnPaneProps) {
  const layers = useLayerList();
  const { settings } = useChartSettings();
  const moveRow = useMovePricePaneRow();
  const rows = indicatorPaneRows(layers, settings.indicators, instanceId);
  const listLabel = rows.length > 1 ? DRAWINGS_AND_INDICATORS_LABEL : INDICATORS_LABEL;
  return (
    <ObjectTreePaneGroup label={label}>
      <ObjectTreePaneList
        rows={rows}
        label={listLabel}
        moveRow={(fromIndex, toIndex) => moveRow(fromIndex, toIndex, instanceId)}
      />
    </ObjectTreePaneGroup>
  );
}

/**
 * One group per indicator that has a pane of its own, in the order its pane stands under the price pane, each group
 * holding that pane's rows: the indicator's own row and the drawings its pane holds, which reorder among each other
 * inside the pane.
 */
function ObjectTreeOwnPaneIndicators() {
  const { settings } = useChartSettings();
  const { ownPanes } = objectTreeIndicatorPanes(settings.indicators);
  return (
    <>
      {ownPanes.map(({ saved }, ownPaneIndex) => (
        <ObjectTreeOwnPane
          key={saved.instanceId}
          instanceId={saved.instanceId}
          label={paneGroupLabel(FIRST_OWN_PANE + ownPaneIndex)}
        />
      ))}
    </>
  );
}

/**
 * The object tree drawer's body: the heading, then the panes of the chart as groups of rows, each group under the one
 * above it with a divider between. The price pane holds every row of the chart in one list, topmost first — the
 * drawings, the price-pane indicators and the price bars among them — ordered by the height each of them paints at, so
 * an indicator row dragged over the bars row paints over the candles and one dragged under it paints under them, and a
 * drawing row dragged past an indicator row really moves that drawing on the chart. A move renumbers the pane's
 * heights, which the chart paints in exactly the order the rows then list. Every pane after the price pane holds its
 * own rows in a list of the same kind: the row of the indicator that draws there and the drawings its pane holds. A
 * tool the app no longer knows has no row, because its label and icon come from the registry.
 */
export function ObjectTreePanel() {
  const layers = useLayerList();
  const { settings } = useChartSettings();
  const moveRow = useMovePricePaneRow();
  const rows = pricePaneRows(layers, settings.indicators);
  return (
    <>
      <h2 className="object-tree-title">Object tree</h2>
      <ObjectTreePaneGroup label={PRICE_PANE_GROUP_LABEL}>
        <ObjectTreePaneList rows={rows} label={DRAWINGS_AND_INDICATORS_LABEL} moveRow={moveRow} />
      </ObjectTreePaneGroup>
      <ObjectTreeOwnPaneIndicators />
    </>
  );
}
