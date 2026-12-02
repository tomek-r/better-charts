import { visualOrderTargetIndex, type PricePaneRow } from '../../object-tree/pricePaneRows';

/**
 * Where each paint-order command moves an indicator: the row it takes among all the price pane's rows, the drawings
 * included, and the row it holds now. A command that would leave the order as it is, because the indicator already
 * sits at that end of its side of the bars or has no row beside it that way, names no row.
 */
export interface VisualOrderTargets {
  readonly frontIndex: number | undefined;
  readonly forwardIndex: number | undefined;
  readonly backwardIndex: number | undefined;
  readonly backIndex: number | undefined;
  readonly ownIndex: number;
}

/** The index of one indicator's row among the price pane's rows; -1 when the pane does not list it. */
function indicatorRowIndex(rows: readonly PricePaneRow[], instanceId: string): number {
  return rows.findIndex((row) => row.kind === 'indicator' && row.indicator.saved.instanceId === instanceId);
}

/**
 * The rows the four paint-order commands move an indicator to, or undefined for one the price pane's rows do not
 * hold: an indicator with a pane of its own has a place of its own under the price pane, so it has no paint order
 * among the price pane's rows.
 */
export function visualOrderTargets(rows: readonly PricePaneRow[], instanceId: string): VisualOrderTargets | undefined {
  const ownIndex = indicatorRowIndex(rows, instanceId);
  if (ownIndex === -1) {
    return undefined;
  }
  return {
    frontIndex: visualOrderTargetIndex(rows, ownIndex, 'front'),
    forwardIndex: visualOrderTargetIndex(rows, ownIndex, 'forward'),
    backwardIndex: visualOrderTargetIndex(rows, ownIndex, 'backward'),
    backIndex: visualOrderTargetIndex(rows, ownIndex, 'back'),
    ownIndex,
  };
}
