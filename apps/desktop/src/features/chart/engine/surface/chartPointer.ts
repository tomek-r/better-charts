import { PointerReadoutPrimitive } from '../legend/pointerReadoutPrimitive';
import type { ChartToolSet } from '../tools/toolSet';
import { isOutsidePane, type ViewportController } from '../viewport/viewportController';

/** The pane cursor over a plot line, which a click there selects the indicator of. */
const PLOT_HOVER_CURSOR = 'pointer';

/**
 * Owns the pane's cursor, for which two things compete: the pointer resting on a plot line the user
 * can click, and the active tool's own cursor. A placement tool keeps its cursor, because a click
 * there draws a drawing instead of selecting.
 */
class ChartCursor {
  private toolCursor: string | undefined;
  private overPlot = false;

  constructor(
    private readonly pane: HTMLElement,
    private readonly isPlacementToolActive: () => boolean,
  ) {}

  /** The active tool's cursor: a placement tool's while it is active, the default tool's otherwise. */
  setToolCursor(toolCursor: string | undefined): void {
    this.toolCursor = toolCursor;
    this.refresh();
  }

  /** Whether the pointer rests on a plotted line the user can click. */
  setOverPlot(overPlot: boolean): void {
    this.overPlot = overPlot;
    this.refresh();
  }

  /** Writes the pane's cursor: the plot line's wins, so the pane offers the click the pointer accepts. */
  private refresh(): void {
    if (this.overPlot && !this.isPlacementToolActive()) {
      this.pane.style.cursor = PLOT_HOVER_CURSOR;
      return;
    }
    this.pane.style.cursor = this.toolCursor ?? '';
  }
}

/**
 * The pane's pointer: the axis labels every pointer shows, the tool the pointer reaches and the cursor the
 * chart sets. A position outside the pane hides both rather than clamping them, because a clamped readout
 * would print a time or price the pointer is not over.
 */
export class ChartPointer {
  /** The label primitive the price series draws; the time zone display hands it the format it paints with. */
  readonly labels: PointerReadoutPrimitive;
  private readonly cursor: ChartCursor;

  constructor(
    pane: HTMLElement,
    private readonly view: () => ViewportController,
    private readonly tools: () => ChartToolSet,
    private readonly repaintOtherPanes: () => void,
  ) {
    this.labels = new PointerReadoutPrimitive(
      () => this.view().viewport(),
      (target) => this.tools().draw(target),
    );
    // The tool set is built after the pointer, so the cursor asks it for the active tool only when it paints.
    this.cursor = new ChartCursor(pane, () => this.tools().isPlacementToolActive());
  }

  /** Follows the pointer over the pane; outside it the labels and the tool's hover both hide. */
  move(x: number, y: number): void {
    const { width, height } = this.view().paneSize();
    if (isOutsidePane(x, y, width, height)) {
      this.hide();
      return;
    }
    this.tools().pointerHover(x, y);
    if (this.labels.move(x, y)) {
      this.repaintOtherPanes();
    }
  }

  hide(): void {
    this.tools().pointerLeave();
    if (this.labels.hide()) {
      this.repaintOtherPanes();
    }
  }

  /** Whether the pointer rests on a plotted line the user can click, which the pane's cursor follows. */
  setOverPlot(overPlot: boolean): void {
    this.cursor.setOverPlot(overPlot);
  }

  /** The active tool's cursor, over which a plotted line's own cursor wins while the pointer rests on it. */
  setToolCursor(toolCursor: string | undefined): void {
    this.cursor.setToolCursor(toolCursor);
  }
}
