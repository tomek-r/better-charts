import type { ReactNode } from 'react';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../chart/engine/drawings/drawingRecord';
import { useChartSettings } from '../chart/chartSettings/ChartSettingsProvider';
import { findChartToolPlugin } from '../tools/registry';
import { useDrawingSelection } from '../tools/drawingToolbar/useDrawingSelection';
import { ObjectTreeBarsRow } from './ObjectTreeBarsRow';
import { ObjectTreeIndicatorRow } from './ObjectTreeIndicatorRow';
import { ObjectTreeRow } from './ObjectTreeRow';
import { objectTreeIndicatorPanes } from './objectTreeIndicatorEntries';
import { pricePaneRows, type PricePaneRow } from './pricePaneRows';
import { useLayerList } from './useLayerList';
import { useLayerReorder, type RowReorder } from './useLayerReorder';
import { useMovePricePaneRow } from './useMovePricePaneRow';

/** The label of the group holding the price pane's rows: the drawings, the price bars and its indicators. */
const PRICE_PANE_GROUP_LABEL = 'Price pane';

/**
 * The label of the price pane's list, one list holding the drawings, the price bars and the price-pane indicators:
 * every row paints over the ones under it, and the bars row marks where the candles stand among them.
 */
const PRICE_PANE_LIST_LABEL = 'Drawings and indicators';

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

/** The React key of one row: a drawing by tool and id, the bars as 'bars', an indicator by its instance id. */
function rowKey(row: PricePaneRow): string {
  if (row.kind === 'indicator') {
    return `indicator:${row.indicator.saved.instanceId}`;
  }
  const { layer } = row;
  return layer.kind === 'bars' ? 'bars' : `${layer.record.toolId}:${layer.record.id}`;
}

interface ObjectTreePricePaneRowProps {
  readonly row: PricePaneRow;
  readonly selected: ChartDrawingSelection | null;
  readonly reorder: RowReorder;
}

/** One row of the price pane: a drawing of any tool, the price bars, or an indicator the price pane draws. */
function ObjectTreePricePaneRow({ row, selected, reorder }: ObjectTreePricePaneRowProps) {
  if (row.kind === 'indicator') {
    return <ObjectTreeIndicatorRow saved={row.indicator.saved} plugin={row.indicator.plugin} reorder={reorder} />;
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

/** The price pane counts as pane 1, and the chart stacks a new own pane under the ones already there. */
const FIRST_OWN_PANE = 2;

/**
 * One group per indicator that has a pane of its own, in the order its pane stands under the price pane, each group
 * holding that indicator's row. The row keeps its place: a pane of its own never crosses the price bars, so it takes
 * no drag and no Alt+Arrow.
 */
function ObjectTreeOwnPaneIndicators() {
  const { settings } = useChartSettings();
  const { ownPanes } = objectTreeIndicatorPanes(settings.indicators);
  return (
    <>
      {ownPanes.map(({ saved, plugin }, ownPaneIndex) => (
        <ObjectTreePaneGroup key={saved.instanceId} label={paneGroupLabel(FIRST_OWN_PANE + ownPaneIndex)}>
          <ul className="object-tree-list" aria-label="Indicators">
            <ObjectTreeIndicatorRow saved={saved} plugin={plugin} />
          </ul>
        </ObjectTreePaneGroup>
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
 * heights, which the chart paints in exactly the order the rows then list. Every pane after the price pane holds the
 * row of the indicator that draws there. A tool the app no longer knows has no row, because its label and icon come
 * from the registry.
 */
export function ObjectTreePanel() {
  const layers = useLayerList();
  const { settings } = useChartSettings();
  const selection = useDrawingSelection();
  const moveRow = useMovePricePaneRow();
  const rows = pricePaneRows(layers, settings.indicators);
  const { forRow, listRef } = useLayerReorder(rows.length, moveRow);

  return (
    <>
      <h2 className="object-tree-title">Object tree</h2>
      <ObjectTreePaneGroup label={PRICE_PANE_GROUP_LABEL}>
        {/* The list takes focus itself when a removal leaves no row to hand it to, so it always renders. */}
        <ul ref={listRef} className="object-tree-list" aria-label={PRICE_PANE_LIST_LABEL} tabIndex={-1}>
          {rows.map((row, rowIndex) => (
            <ObjectTreePricePaneRow key={rowKey(row)} row={row} selected={selection} reorder={forRow(rowIndex)} />
          ))}
        </ul>
      </ObjectTreePaneGroup>
      <ObjectTreeOwnPaneIndicators />
    </>
  );
}
