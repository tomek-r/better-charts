import { PRICE_PANE } from '../drawings/drawingPaneStore';
import type { DrawingRegistry } from '../drawings/drawingRegistry';
import type { DrawingRef } from '../drawings/drawingStack';
import type { PaneScopedGeometry } from './paneGeometry';
import { ownsPresses, type ChartDrawingPaintTarget, type ChartDrawTarget } from './toolContract';
import type { ToolEntry } from './toolEntries';

/**
 * The paints of a tool set: one layer pass over the tools, one pass over the gesture or the axis of
 * an own pane, and one run of the drawings' stacking order. The tools, the registry and the geometry
 * are the set's own, so every pane answer and every height order stays the one the set resolved.
 */
export class ChartToolPainter {
  constructor(
    private readonly entries: readonly ToolEntry[],
    private readonly registry: DrawingRegistry,
    private readonly geometry: PaneScopedGeometry,
  ) {}

  /**
   * One layer pass: every tool, in registry order, each isolated by save/restore so none leaks canvas
   * state. A tool draws its own content here, in the price pane's scale, and the drawings paint from
   * the host series, one run at a time, from the place the merged height order gives them.
   */
  draw(target: ChartDrawTarget): void {
    for (const { tool } of this.entries) {
      this.paintIsolated(target.context, () => tool.draw(target));
    }
  }

  /**
   * One own pane's layer pass: the preview of the gesture running on that pane, and the finished result a
   * tool holds, from the tools that own their presses. A gesture belongs to one pane, so a tool running none
   * here paints only a result it holds.
   */
  drawOnOwnPane(target: ChartDrawTarget, paneId: string): void {
    this.geometry.within(paneId, () => {
      for (const entry of this.entries) {
        if (!entry.tool.hasGesture() && !entry.tool.holdsResult()) {
          continue;
        }
        this.paintOwnPaneTool(target, paneId, entry);
      }
    });
  }

  /** One own pane's axis pass: every tool that owns its presses paints it in that pane's own scale. */
  drawOwnPaneAxis(target: ChartDrawTarget, paneId: string): void {
    this.geometry.within(paneId, () => {
      for (const entry of this.entries) {
        this.paintOwnPaneTool(target, paneId, entry);
      }
    });
  }

  /** One run of the stacking order, bottom to top, each drawing painted by its own tool and isolated. */
  paintDrawingRefs(target: ChartDrawingPaintTarget, refs: readonly DrawingRef[]): void {
    for (const { toolId, drawingId } of refs) {
      const tool = this.findEntry(toolId)?.tool;
      // A hidden drawing, or one the current timeframe hides, keeps its place in the order but paints nothing.
      if (tool === undefined || tool.drawings?.isVisible(drawingId) !== true) {
        continue;
      }
      if (!this.registry.isShownHere({ toolId, drawingId })) {
        continue;
      }
      const pane = this.registry.paneOf({ toolId, drawingId });
      this.geometry.within(pane, () =>
        this.paintIsolated(target.context, () =>
          tool.drawDrawing(pane === PRICE_PANE ? target : { ...target, viewport: this.geometry.viewport() }, drawingId),
        ),
      );
    }
  }

  /** One tool's own pane paint, isolated, and only for a tool that owns its presses there. */
  private paintOwnPaneTool(target: ChartDrawTarget, paneId: string, entry: ToolEntry): void {
    if (!ownsPresses(entry.definition)) {
      return;
    }
    this.paintIsolated(target.context, () =>
      entry.tool.draw({ ...target, paneId, viewport: this.geometry.viewport() }),
    );
  }

  /** Runs one paint step with the canvas state saved around it, so no tool leaks styles into the next. */
  private paintIsolated(context: CanvasRenderingContext2D, paint: () => void): void {
    context.save();
    try {
      paint();
    } finally {
      context.restore();
    }
  }

  /** The tool registered under the id, or undefined: a drawing of an unknown tool paints nothing. */
  private findEntry(id: string): ToolEntry | undefined {
    return this.entries.find(({ definition }) => definition.id === id);
  }
}
