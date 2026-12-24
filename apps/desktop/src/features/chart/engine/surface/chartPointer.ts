import { PointerReadoutPrimitive } from '../legend/pointerReadoutPrimitive';
import { drawCrosshairLines, type CrosshairPoint } from '../legend/crosshairLines';
import type { ChartPointerPosition } from '../legend/pointerPosition';
import type { ChartDrawTarget } from '../tools/toolContract';
import type { ChartToolSet } from '../tools/toolSet';
import { isOutsidePane, type ViewportController } from '../viewport/viewportController';
import type { ChartSizedLineAppearance } from './chartAppearance';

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

/** What the pointer reads from the chart: its view, its tools, its appearance and its symbol. */
export interface ChartPointerDependencies {
  readonly view: () => ViewportController;
  readonly tools: () => ChartToolSet;
  readonly repaintOtherPanes: () => void;
  readonly crosshairStyle: () => ChartSizedLineAppearance;
  readonly symbol: () => string;
  /** Told the time a synced crosshair names whenever it changes, even while the own pointer is on the pane. */
  readonly followSyncedTime: (timeSeconds: number | null) => void;
}

/** Whether two reported positions name the same place; two absences are the same. */
function samePosition(left: ChartPointerPosition | null, right: ChartPointerPosition | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.symbol === right.symbol && left.timeSeconds === right.timeSeconds && left.price === right.price;
}

/**
 * The pane's pointer: the axis labels every pointer shows, the tool the pointer reaches, the cursor the
 * chart sets and the crosshair another chart reported while the own pointer is away. A position outside
 * the pane hides both rather than clamping them, because a clamped readout would print a time or price the
 * pointer is not over.
 */
export class ChartPointer {
  /** The label primitive the price series draws; the time zone display hands it the format it paints with. */
  readonly labels: PointerReadoutPrimitive;
  /** Told the user's own pointer position on the price pane, or null while it names no time. */
  onMoved?: (position: ChartPointerPosition | null) => void;
  private readonly cursor: ChartCursor;
  /** The crosshair another chart reported, shown while the own pointer is away; resolved at draw time. */
  private synced: ChartPointerPosition | null = null;

  constructor(
    pane: HTMLElement,
    private readonly dependencies: ChartPointerDependencies,
  ) {
    this.labels = new PointerReadoutPrimitive(
      () => this.dependencies.view().viewport(),
      (target) => {
        this.dependencies.tools().draw(target);
        this.drawSyncedLines(target);
      },
      () => this.syncedPoint(),
    );
    // The tool set is built after the pointer, so the cursor asks it for the active tool only when it paints.
    this.cursor = new ChartCursor(pane, () => this.dependencies.tools().isPlacementToolActive());
  }

  /** Follows the pointer over the pane; outside it the labels and the tool's hover both hide. */
  move(x: number, y: number): void {
    const { width, height } = this.dependencies.view().paneSize();
    if (isOutsidePane(x, y, width, height)) {
      this.hide();
      return;
    }
    this.dependencies.tools().pointerHover(x, y);
    if (this.labels.move(x, y)) {
      this.dependencies.repaintOtherPanes();
    }
    this.reportMoved();
  }

  hide(): void {
    this.dependencies.tools().pointerLeave();
    if (this.labels.hide()) {
      this.dependencies.repaintOtherPanes();
    }
    this.reportMoved();
  }

  /**
   * Shows the crosshair another chart reported while the own pointer is away, or clears it. Repaints the
   * price pane, the axes and the other panes only when the position changed.
   */
  showSynced(position: ChartPointerPosition | null): void {
    if (samePosition(this.synced, position)) {
      return;
    }
    this.synced = position;
    this.dependencies.followSyncedTime(position === null ? null : position.timeSeconds);
    if (this.labels.ownPointerOnPane()) {
      return;
    }
    this.labels.refreshLabels();
    this.dependencies.repaintOtherPanes();
  }

  /** Paints the synced crosshair's lines above the trading overlays while the own pointer is away. */
  drawSyncedLines(target: ChartDrawTarget): void {
    if (this.labels.ownPointerOnPane()) {
      return;
    }
    const point = this.syncedPoint();
    if (point === null) {
      return;
    }
    drawCrosshairLines(target, point, this.dependencies.crosshairStyle());
  }

  /** Whether the pointer rests on a plotted line the user can click, which the pane's cursor follows. */
  setOverPlot(overPlot: boolean): void {
    this.cursor.setOverPlot(overPlot);
  }

  /** The active tool's cursor, over which a plotted line's own cursor wins while the pointer rests on it. */
  setToolCursor(toolCursor: string | undefined): void {
    this.cursor.setToolCursor(toolCursor);
  }

  /** Tells the controller where the own pointer rests, or that it names no position. */
  private reportMoved(): void {
    const position = this.labels.ownPointerPosition();
    this.onMoved?.(position === null ? null : { symbol: this.dependencies.symbol(), ...position });
  }

  /** The synced position in pane CSS px, resolved now so a scrolling or updating chart keeps its bar. */
  private syncedPoint(): CrosshairPoint | null {
    const synced = this.synced;
    if (synced === null) {
      return null;
    }
    const view = this.dependencies.view();
    const x = view.barX(synced.timeSeconds);
    const { width, height } = view.paneSize();
    if (!Number.isFinite(x) || x < 0 || x > width) {
      return null;
    }
    return { x, y: this.syncedY(synced, view, height) };
  }

  /** The pane y of a synced price while the position names this chart's symbol and lies inside the pane. */
  private syncedY(synced: ChartPointerPosition, view: ViewportController, paneHeight: number): number | null {
    if (synced.symbol !== this.dependencies.symbol() || synced.price === null) {
      return null;
    }
    const y = view.priceToY(synced.price);
    return Number.isFinite(y) && y >= 0 && y <= paneHeight ? y : null;
  }
}
