import type { PositionDrag } from './positionOverlayTypes';
import { orderOverlayId } from './overlayIds';

type DragKind = PositionDrag['kind'];

/** The dragged line renders at the preview price; every other line keeps its own. */
export function dragPrice(drag: PositionDrag | null, kind: DragKind, id: string, base: number | undefined) {
  return drag && drag.kind === kind && drag.id === id ? drag.price : base;
}

/** The live money label of the dragged level, else the committed one. */
export function dragMoney(drag: PositionDrag | null, kind: DragKind, id: string, fallback: string | undefined) {
  return drag && drag.kind === kind && drag.id === id && drag.money !== undefined ? drag.money : fallback;
}

/**
 * The exit prices an order row paints: its committed exits, the order drag's exit preview over them while
 * the whole order is dragged, then the single-exit drag price over that. Exit drags carry the order: prefix.
 */
export function orderExitPrices(
  drag: PositionDrag | null,
  order: { readonly id: string; readonly stopLoss?: number; readonly takeProfit?: number },
): { readonly stopLoss: number | undefined; readonly takeProfit: number | undefined } {
  const orderDrag = drag?.kind === 'order' && drag.id === order.id ? drag : undefined;
  const previewedStopLoss = orderDrag?.exitPreview ? orderDrag.stopLoss : order.stopLoss;
  const previewedTakeProfit = orderDrag?.exitPreview ? orderDrag.takeProfit : order.takeProfit;
  const orderId = orderOverlayId(order.id);
  return {
    stopLoss: dragPrice(drag, 'sl', orderId, previewedStopLoss),
    takeProfit: dragPrice(drag, 'tp', orderId, previewedTakeProfit),
  };
}
