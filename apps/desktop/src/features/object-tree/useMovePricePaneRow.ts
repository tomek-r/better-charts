import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { useIndicatorRowCommands, useLatestSettings } from '../indicators/useIndicatorCommands';
import { paneRows, pricePaneRowEdits } from './pricePaneRows';

/**
 * The move of one pane's row, which the object tree's drags and every paint-order command share: it reads that
 * pane's rows when it is called — the price pane's while no pane id is given — so the indexes are the ones the rows
 * were listed with, and writes the heights that changed to the drawings and to the saved indicators, which leaves the
 * chart painting the pane in exactly the order the rows then list. A move that changes no height writes nothing at
 * all.
 */
export function useMovePricePaneRow(): (fromIndex: number, toIndex: number, paneId?: string) => void {
  const { chart } = useChartResources();
  const { setPricePaneZOrders } = useIndicatorRowCommands();
  const latestSettings = useLatestSettings();

  return (fromIndex: number, toIndex: number, paneId?: string) => {
    const rows = paneRows(chart.current?.drawings.layerList() ?? [], latestSettings.current.indicators, paneId);
    const edits = pricePaneRowEdits(rows, fromIndex, toIndex);
    if (edits.drawings !== undefined) {
      chart.current?.drawings.setZOrders(edits.drawings);
    }
    if (edits.indicators !== undefined) {
      setPricePaneZOrders(edits.indicators);
    }
  };
}
