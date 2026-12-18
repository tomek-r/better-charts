import { drawingKeyOf, type DrawingRef } from './drawingStack';

/**
 * The pane one drawing belongs to: the instance id of the indicator whose own pane it sits on, or null
 * for the price pane, which has no id of its own.
 */
export type DrawingPaneId = string | null;

/** The price pane, which every drawing belongs to unless one of its own pane takes it. */
export const PRICE_PANE = null;

/** What an import hands over for one drawing: where it lives and which pane it paints on. */
interface StoredDrawingPane {
  readonly toolId: string;
  readonly id: string;
  readonly paneId?: string;
}

/**
 * Which pane each drawing belongs to, for every tool of the chart. A drawing it does not hold belongs
 * to the price pane, so only the drawings an indicator's own pane took take space here.
 */
export class DrawingPaneStore {
  private readonly byDrawing = new Map<string, string>();

  of(ref: DrawingRef): DrawingPaneId {
    return this.byDrawing.get(drawingKeyOf(ref)) ?? PRICE_PANE;
  }

  /** A drawing on the price pane is what the store does not hold, so setting it forgets the drawing. */
  set(ref: DrawingRef, paneId: DrawingPaneId): void {
    if (paneId === PRICE_PANE) {
      this.byDrawing.delete(drawingKeyOf(ref));
      return;
    }
    this.byDrawing.set(drawingKeyOf(ref), paneId);
  }

  remove(ref: DrawingRef): void {
    this.byDrawing.delete(drawingKeyOf(ref));
  }

  /** Forgets every drawing, then holds the ones the records name. */
  replace(records: readonly StoredDrawingPane[]): void {
    this.byDrawing.clear();
    for (const { toolId, id, paneId } of records) {
      this.set({ toolId, drawingId: id }, paneId ?? PRICE_PANE);
    }
  }

  clear(): void {
    this.byDrawing.clear();
  }
}
