import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { useIndicatorRowCommands, useLatestSettings } from '../indicators/useIndicatorCommands';
import { pricePaneRowEdits, pricePaneRows } from './pricePaneRows';

/**
 * The move of one price-pane row, which the object tree's drags and every paint-order command share: it reads the
 * pane's rows when it is called, so the indexes are the ones the rows were listed with, and writes the heights that
 * changed to the drawings and to the saved indicators, which leaves the chart painting the pane in exactly the order
 * the rows then list. A move that changes no height writes nothing at all.
 */
export function useMovePricePaneRow(): (fromIndex: number, toIndex: number) => void {
  const { chart } = useChartResources();
  const { setPricePaneZOrders } = useIndicatorRowCommands();
  const latestSettings = useLatestSettings();

  return (fromIndex: number, toIndex: number) => {
    const rows = pricePaneRows(chart.current?.drawings.layerList() ?? [], latestSettings.current.indicators);
    const edits = pricePaneRowEdits(rows, fromIndex, toIndex);
    if (edits.drawings !== undefined) {
      chart.current?.drawings.setZOrders(edits.drawings);
    }
    if (edits.indicators !== undefined) {
      setPricePaneZOrders(edits.indicators);
    }
  };
}
