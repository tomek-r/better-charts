import { samePlainValue } from '../../../../shared/samePlainValue';
import type { ChartDrawingCommands, DeleteDrawingsOptions, ShownDrawingSettings } from './chartDrawings';
import type {
  ChartDrawingPoint,
  ChartDrawingRecord,
  ChartDrawingSelection,
  ChartToolDrawingRecord,
} from './drawingRecord';
import { PRICE_PANE, DrawingPaneStore, type DrawingPaneId } from './drawingPaneStore';
import { DrawingStack, drawingRefs, type DrawingRef, type DrawingStackEntry, type DrawingZOrder } from './drawingStack';
import type { DrawingTimeframeVisibility } from './timeframeVisibility';
import { TimeframeVisibilityStore } from './timeframeVisibilityStore';
import type { SettingValues } from '../settings/settingInputs';
import type { ChartToolDrawings } from './toolDrawings';

/** One registered tool as the registry sees it: its id and, when it places drawings, their operations. */
export interface DrawingSource {
  readonly toolId: string;
  readonly drawings: ChartToolDrawings | undefined;
}

/** What the owner of the registry hears about: the painted selection and the changed drawing set. */
export interface DrawingRegistryListeners {
  selectionChanged(selection: ChartDrawingSelection | null): void;
  drawingsChanged(): void;
  /**
   * Asked, not told: whether something paints over a drawing's height at a point of one pane. Nothing does
   * without it.
   */
  readonly coveredAt?: DrawingCoverage;
  /**
   * Asked, not told: whether the indicator pane the id names is on the chart. A drawing on a pane that is
   * gone is hidden like one the current timeframe hides; without it every pane is on the chart.
   */
  readonly isPaneShown?: (paneId: string) => boolean;
  /**
   * Asked, not told: the highest height the price pane's indicators paint at, so a new drawing lands over them.
   * Nothing paints over a drawing without it, and the bars alone hold the pane at zero.
   */
  readonly highestIndicatorZOrder?: () => number;
}

/**
 * Whether something that is not a drawing paints over the given height at a point of one pane: an indicator plot
 * higher in that pane's order hides the drawing under it there, so a press on that point belongs to the plot.
 */
export type DrawingCoverage = (x: number, y: number, zOrder: number, paneId: DrawingPaneId) => boolean;

/** The drawing a tool paints as selected, kept so the next selection can clear it first. */
interface DrawingHighlight {
  readonly source: DrawingSource;
  readonly drawingId: string;
}

/**
 * The drawing the user has selected, if any. It notifies its listener only once the
 * selection really changed, so a press on the already selected drawing repaints nothing.
 */
class DrawingSelectionState {
  private selection: ChartDrawingSelection | null = null;

  constructor(private readonly onChanged: (selection: ChartDrawingSelection | null) => void) {}

  current(): ChartDrawingSelection | null {
    return this.selection;
  }

  set(selection: ChartDrawingSelection | null): void {
    if (isSameSelection(this.selection, selection)) {
      return;
    }
    this.selection = selection;
    this.onChanged(selection);
  }

  /** Drops the selection when it is this drawing: a deleted or replaced drawing leaves nothing selected. */
  clearIfDrawing(toolId: string, drawingId: string): void {
    const selection = this.selection;
    if (selection?.toolId === toolId && selection.drawingId === drawingId) {
      this.set(null);
    }
  }
}

/** Same drawing of the same tool with the same lock and visibility: nothing a toolbar or a paint would show changed. */
function isSameSelection(current: ChartDrawingSelection | null, next: ChartDrawingSelection | null): boolean {
  return samePlainValue(current, next);
}

/** Whether the selection still names the drawing the registry highlighted before it. */
function namesHighlighted(selection: ChartDrawingSelection | null, highlight: DrawingHighlight): boolean {
  return (
    selection !== null && selection.toolId === highlight.source.toolId && selection.drawingId === highlight.drawingId
  );
}

/** The pane field a stored record carries: only a drawing off the price pane names one, never an empty field. */
function paneField(paneId: DrawingPaneId): { readonly paneId?: string } {
  return paneId === PRICE_PANE ? {} : { paneId };
}

/**
 * Every drawing of every tool as one set: the selection, the user's commands on a drawing, the single
 * stacking order, the timeframes each drawing paints on, and the records the app saves. It knows the
 * tools only through their drawing operations; which tool is active and how pointers route stay with
 * the tool set. The decimals of a pane stay there too: it holds each drawing's pane but no pane's scale,
 * so `ownPaneDigits` is the tool set's answer, not this one's; locking every drawing at once and the text
 * edit a tool walks stay with the tool set too, while hiding every drawing at once is this set's own
 * switch, which leaves each drawing's own visible flag as it was and saves nothing.
 */
export class DrawingRegistry implements Omit<ChartDrawingCommands, 'ownPaneDigits' | 'setAllLocked' | 'editNextText'> {
  /** The chart's single stacking order, shared by every tool's drawings. */
  private readonly stack = new DrawingStack();
  /** The selected drawing; the state decides whether a new selection really differs. */
  private readonly selectionState = new DrawingSelectionState((selection) => this.paintSelection(selection));
  private highlight: DrawingHighlight | null = null;
  /** On which timeframes each drawing paints; the tools never see it, only the paint and hit passes do. */
  private readonly timeframeVisibility = new TimeframeVisibilityStore();
  /** On which pane each drawing sits, which the tools never see either: only routing and painting will. */
  private readonly panes = new DrawingPaneStore();
  /** Whether every drawing is hidden at once, on top of each drawing's own visible flag; nothing saved. */
  private allHidden = false;

  constructor(
    private readonly sources: readonly DrawingSource[],
    private readonly currentTimeframe: () => string,
    private readonly listeners: DrawingRegistryListeners,
  ) {}

  /** The drawing the user has selected, or null. */
  selectedDrawing(): ChartDrawingSelection | null {
    return this.selectionState.current();
  }

  /**
   * Selects one drawing of any tool, hidden or not, which is what the object tree asks for.
   * An unknown tool or drawing leaves the selection exactly as it was.
   */
  selectDrawing(toolId: string, drawingId: string): void {
    const selection = this.selectionFor(toolId, drawingId);
    if (selection !== null) {
      this.selectionState.set(selection);
    }
  }

  clearSelection(): void {
    this.selectionState.set(null);
  }

  /** The topmost drawing of one pane under a point of it; null when none is hit or an indicator plot covers it. */
  drawingAt(x: number, y: number, paneId: DrawingPaneId = PRICE_PANE): ChartDrawingSelection | null {
    return this.hitTestDrawings(x, y, paneId);
  }

  /**
   * Picks the topmost drawing of one pane under a point of it, or clears the selection on a miss. A drawing an
   * indicator plot paints over at that point is a miss too, so the press goes on to pick the plot on top.
   */
  selectDrawingAt(x: number, y: number, paneId: DrawingPaneId = PRICE_PANE): void {
    this.selectionState.set(this.drawingAt(x, y, paneId));
  }

  /**
   * A tool committed a new drawing: the pane it went on is stored, then it becomes the selection and the
   * change is reported for saving.
   */
  commitDrawing(toolId: string, drawingId: string, paneId: DrawingPaneId = PRICE_PANE): void {
    this.panes.set({ toolId, drawingId }, paneId);
    this.selectionState.set(this.selectionFor(toolId, drawingId));
    this.listeners.drawingsChanged();
  }

  /** The pane one drawing sits on; the price pane while it belongs to no other. */
  paneOf(ref: DrawingRef): DrawingPaneId {
    return this.panes.of(ref);
  }

  /** Removes one drawing of any tool, even when it is locked; false when there is no such drawing. */
  deleteDrawing(toolId: string, drawingId: string): boolean {
    return this.removeAndReport(toolId, drawingId);
  }

  /**
   * Removes one drawing of any tool when it has nothing to show yet, with everything the registry keeps
   * for it, and reports the change; false when it has something to show or does not exist.
   */
  dropDrawingIfEmpty(toolId: string, drawingId: string): boolean {
    if (!this.isEmptyDrawing({ toolId, drawingId })) {
      return false;
    }
    return this.removeAndReport(toolId, drawingId);
  }

  /**
   * Removes every drawing of one indicator's own pane, locked ones too, and reports them as one change:
   * a pane the user closed takes the drawings it held with it; false when it held none.
   */
  deleteDrawingsOn(paneId: string): boolean {
    return this.removeDrawingsOf(this.existingRefs().filter((ref) => this.panes.of(ref) === paneId));
  }

  /**
   * Removes every drawing of the chart, locked ones too when asked, and reports them as one change;
   * false when it removed nothing.
   */
  deleteDrawings({ includeLocked }: DeleteDrawingsOptions): boolean {
    return this.removeDrawingsOf(this.existingRefs().filter((ref) => includeLocked || !this.isLocked(ref)));
  }

  /** Locks or unlocks one drawing of any tool, which then ignores edit gestures or accepts them again. */
  setDrawingLocked(toolId: string, drawingId: string, locked: boolean): void {
    if (this.drawingsOf(toolId)?.setLocked(drawingId, locked) !== true) {
      return;
    }
    this.refreshSelectionOf(toolId, drawingId);
    this.listeners.drawingsChanged();
  }

  /** Hides or shows one drawing; hiding the selected drawing drops the selection with it. */
  setDrawingVisible(toolId: string, drawingId: string, visible: boolean): void {
    if (this.drawingsOf(toolId)?.setVisible(drawingId, visible) !== true) {
      return;
    }
    if (!visible) {
      this.selectionState.clearIfDrawing(toolId, drawingId);
    }
    // A shown drawing can still be the selection, so its flags are re-read for the toolbar.
    this.refreshSelectionOf(toolId, drawingId);
    this.listeners.drawingsChanged();
  }

  /**
   * Hides or shows every drawing of every tool at once, on top of each drawing's own visible flag, which
   * never changes. Nothing is saved, so no change is reported; a selection hidden here is dropped.
   */
  setAllHidden(hidden: boolean): void {
    this.allHidden = hidden;
    this.dropSelectionIfHiddenHere();
  }

  /**
   * Sets on which timeframes one drawing paints, reported once for saving. A drawing the new setting hides
   * on the current timeframe loses the selection, like a hidden one; an unknown drawing changes nothing.
   */
  setDrawingTimeframeVisibility(toolId: string, drawingId: string, visibility: DrawingTimeframeVisibility): void {
    if (this.selectionFor(toolId, drawingId) === null) {
      return;
    }
    this.timeframeVisibility.set({ toolId, drawingId }, visibility);
    this.dropSelectionIfHiddenHere();
    this.listeners.drawingsChanged();
  }

  /** Applies new settings to one drawing; the owner saves when the tool accepted them. */
  setDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    if (this.drawingsOf(toolId)?.setSettings(drawingId, settings) === true) {
      this.listeners.drawingsChanged();
    }
  }

  /**
   * Shows other settings on one drawing without storing them or reporting a change, so nothing is saved:
   * what a settings dialog shows while the user edits. `endDrawingSettingsPreview` puts the stored ones back.
   */
  previewDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    this.drawingsOf(toolId)?.previewSettings(drawingId, settings);
  }

  /** Drops a settings preview and shows the stored settings again, without reporting a change, so nothing is saved. */
  endDrawingSettingsPreview(toolId: string, drawingId: string): void {
    this.drawingsOf(toolId)?.endSettingsPreview(drawingId);
  }

  /**
   * Shows other anchors on one drawing without storing them or reporting a change, so nothing is saved:
   * what a placement gesture paints while the user drags. `endDrawingPointsPreview` puts the stored ones back.
   */
  previewDrawingPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): void {
    this.drawingsOf(toolId)?.previewPoints(drawingId, points);
  }

  /** Drops an anchors preview and shows the stored anchors again, without reporting a change, so nothing is saved. */
  endDrawingPointsPreview(toolId: string, drawingId: string): void {
    this.drawingsOf(toolId)?.endPointsPreview(drawingId);
  }

  /** Moves one drawing to new anchors; answers whether the tool accepted them, and only then reports a change. */
  setDrawingPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): boolean {
    if (this.drawingsOf(toolId)?.setPoints(drawingId, points) !== true) {
      return false;
    }
    this.refreshSelectionOf(toolId, drawingId);
    this.listeners.drawingsChanged();
    return true;
  }

  /** The chart's single stacking order, bottom to top, healed against the drawings that really exist. */
  drawingStack(): readonly DrawingStackEntry[] {
    return this.stack.entries(this.existingRefs(), this.listeners.highestIndicatorZOrder?.() ?? 0);
  }

  /** The height of every drawing in the stacking order, bottom first, with the drawing it holds. */
  drawingZOrders(): DrawingZOrder[] {
    return drawingRefs(this.drawingStack()).flatMap((ref) => {
      const zOrder = this.stack.zOrderOf(ref);
      return zOrder === undefined ? [] : [{ ref, zOrder }];
    });
  }

  /** The heights of one pane's drawings alone, bottom first, as that pane paints and hits them. */
  drawingZOrdersOn(paneId: DrawingPaneId): DrawingZOrder[] {
    return this.drawingZOrders().filter(({ ref }) => this.panes.of(ref) === paneId);
  }

  /**
   * Sets the height of drawings in the price pane's shared order, which is what a move of the indicators or of
   * another tool leaves behind: a height that really changed reorders every tool to the new order and is
   * reported once for saving.
   */
  setDrawingZOrders(heights: readonly DrawingZOrder[]): void {
    if (!this.stack.setZOrders(heights)) {
      return;
    }
    this.arrangeTools();
    this.listeners.drawingsChanged();
  }

  /**
   * Every drawing in the chart's stacking order, bottom first, stamped with its tool, its height and its
   * side. A drawing with nothing to show yet is a draft and is never saved, so it is left out.
   */
  exportDrawings(): ChartDrawingRecord[] {
    return drawingRefs(this.drawingStack()).flatMap<ChartDrawingRecord>((ref) => {
      if (this.isEmptyDrawing(ref)) {
        return [];
      }
      const record = this.exportedRecord(ref);
      const zOrder = this.stack.zOrderOf(ref);
      return record === undefined || zOrder === undefined ? [] : [{ ...record, zOrder, belowBars: zOrder < 0 }];
    });
  }

  /**
   * The settings each drawing is shown with, in the chart's stacking order and a settings dialog's preview
   * included; nothing is saved from these, which is why `exportDrawings` keeps the stored ones.
   */
  shownDrawingSettings(): ShownDrawingSettings[] {
    return drawingRefs(this.drawingStack()).flatMap(({ toolId, drawingId }) => {
      const settings = this.drawingsOf(toolId)?.settingsShown(drawingId);
      return settings === undefined ? [] : [{ toolId, id: drawingId, settings }];
    });
  }

  /** Replaces every tool's drawings and the order they stack in; records of unknown tool ids are dropped. */
  replaceDrawings(records: readonly ChartDrawingRecord[]): void {
    for (const { toolId, drawings } of this.sources) {
      drawings?.importRecords(records.filter((record) => record.toolId === toolId));
    }
    this.timeframeVisibility.replace(records);
    this.panes.replace(records);
    this.stack.replace(
      records
        .filter((record) => this.findSource(record.toolId) !== undefined)
        .map((record) => ({
          ref: { toolId: record.toolId, drawingId: record.id },
          belowBars: record.belowBars,
          zOrder: record.zOrder,
        })),
    );
    // The selection clears once the new set is in place, so a draft it held is replaced rather than dropped.
    this.selectionState.set(null);
  }

  /**
   * Drops the stacking order, the timeframes each drawing paints on and the pane each sits on; the tools
   * drop their own drawings.
   */
  clearStackAndTimeframes(): void {
    this.stack.clear();
    this.timeframeVisibility.clear();
    this.panes.clear();
  }

  /** Whether every drawing of every tool is hidden at once, whatever each drawing's own visible flag says. */
  allDrawingsHidden(): boolean {
    return this.allHidden;
  }

  /**
   * Whether the drawing paints and is hit here: false while every drawing is hidden at once, which comes
   * before the pane and the timeframe rules, false while the indicator pane it sits on is off the chart,
   * which comes before the timeframe rule, and otherwise what its timeframe setting says on the current
   * timeframe.
   */
  isShownHere(ref: DrawingRef): boolean {
    if (this.allHidden) {
      return false;
    }
    const paneId = this.panes.of(ref);
    // The price pane is always on the chart, so the owner is asked about an indicator's own pane alone.
    if (paneId !== PRICE_PANE && this.listeners.isPaneShown?.(paneId) === false) {
      return false;
    }
    return this.timeframeVisibility.isShown(ref, this.currentTimeframe());
  }

  /** A selection the current timeframe hides is dropped, as hiding the drawing outright drops it. */
  dropSelectionIfHiddenHere(): void {
    const selection = this.selectionState.current();
    if (selection !== null && !this.isShownHere({ toolId: selection.toolId, drawingId: selection.drawingId })) {
      this.selectionState.set(null);
    }
  }

  /** Every drawing that really exists, in registry order and each tool's own paint order. */
  private existingRefs(): DrawingRef[] {
    return this.sources.flatMap(({ toolId, drawings }) =>
      (drawings?.drawingIds() ?? []).map((drawingId) => ({ toolId, drawingId })),
    );
  }

  /** Reorders every tool's own drawings to the chart's stacking order, so each tool paints and hits in it too. */
  private arrangeTools(): void {
    const entries = this.drawingStack();
    for (const { toolId, drawings } of this.sources) {
      drawings?.arrange(this.stackedIdsOf(toolId, entries));
    }
  }

  /** The ids of one tool's drawings in the chart's order, which is the order its collection needs too. */
  private stackedIdsOf(toolId: string, entries: readonly DrawingStackEntry[]): string[] {
    return drawingRefs(entries)
      .filter((ref) => ref.toolId === toolId)
      .map(({ drawingId }) => drawingId);
  }

  /**
   * The topmost drawing of one pane under a point of it, in the chart's stacking order and below-bars drawings
   * included; null when none is hit or when an indicator plot over the topmost hit drawing covers the point.
   */
  private hitTestDrawings(x: number, y: number, paneId: DrawingPaneId): ChartDrawingSelection | null {
    for (const ref of drawingRefs(this.drawingStack()).reverse()) {
      const { toolId, drawingId } = ref;
      if (this.panes.of(ref) !== paneId || !this.isShownHere(ref)) {
        continue;
      }
      if (this.drawingsOf(toolId)?.hits(drawingId, x, y) === true) {
        return this.isCovered(ref, x, y, paneId) ? null : this.selectionFor(toolId, drawingId);
      }
    }
    return null;
  }

  /** Whether something higher in that pane's order paints over the drawing at the point. */
  private isCovered(ref: DrawingRef, x: number, y: number, paneId: DrawingPaneId): boolean {
    const zOrder = this.stack.zOrderOf(ref);
    return zOrder !== undefined && this.listeners.coveredAt?.(x, y, zOrder, paneId) === true;
  }

  /**
   * Drops one drawing from the tool, the order, the timeframes and the panes, and from the selection when it
   * was selected; each caller reports the change it made. False when the tool has no such drawing.
   */
  private removeDrawing(toolId: string, drawingId: string): boolean {
    if (this.drawingsOf(toolId)?.delete(drawingId) !== true) {
      return false;
    }
    const ref = { toolId, drawingId };
    this.selectionState.clearIfDrawing(toolId, drawingId);
    this.timeframeVisibility.remove(ref);
    this.panes.remove(ref);
    return true;
  }

  /** Removes the given drawings and reports them as one change; false when none of them went. */
  private removeDrawingsOf(refs: readonly DrawingRef[]): boolean {
    const removed = refs.filter(({ toolId, drawingId }) => this.removeDrawing(toolId, drawingId));
    if (removed.length === 0) {
      return false;
    }
    this.listeners.drawingsChanged();
    return true;
  }

  /** Drops one drawing from the registry and reports the change; false when the tool has no such drawing. */
  private removeAndReport(toolId: string, drawingId: string): boolean {
    if (!this.removeDrawing(toolId, drawingId)) {
      return false;
    }
    this.listeners.drawingsChanged();
    return true;
  }

  /** Whether one drawing is locked, which keeps it out of a remove that leaves locked drawings. */
  private isLocked(ref: DrawingRef): boolean {
    return this.recordOf(ref.toolId, ref.drawingId)?.locked === true;
  }

  /** Whether one drawing has nothing to show yet, so it is never saved. */
  private isEmptyDrawing(ref: DrawingRef): boolean {
    return this.drawingsOf(ref.toolId)?.isEmpty(ref.drawingId) === true;
  }

  /** One drawing as its tool exports it; undefined when the tool is unknown or has no such drawing. */
  private recordOf(toolId: string, drawingId: string): ChartToolDrawingRecord | undefined {
    return this.drawingsOf(toolId)
      ?.exportRecords()
      .find(({ id }) => id === drawingId);
  }

  /** One drawing as the app stores it, minus the side of the bars and the height, which only the order knows. */
  private exportedRecord(ref: DrawingRef): Omit<ChartDrawingRecord, 'belowBars' | 'zOrder'> | undefined {
    const { toolId, drawingId } = ref;
    const record = this.recordOf(toolId, drawingId);
    return record === undefined
      ? undefined
      : {
          ...record,
          toolId,
          timeframeVisibility: this.timeframeVisibility.of(ref),
          ...paneField(this.panes.of(ref)),
        };
  }

  /** The selection for one drawing; its flags come from the tool's exported record. */
  private selectionFor(toolId: string, drawingId: string): ChartDrawingSelection | null {
    const record = this.recordOf(toolId, drawingId);
    return record === undefined ? null : { toolId, drawingId, locked: record.locked, visible: record.visible };
  }

  /**
   * Re-reads the selection of one drawing after its flags changed, so a toolbar shows the new lock or
   * visibility; a selection of another drawing, or no selection, stays untouched.
   */
  private refreshSelectionOf(toolId: string, drawingId: string): void {
    const selection = this.selectionState.current();
    if (selection === null || selection.toolId !== toolId || selection.drawingId !== drawingId) {
      return;
    }
    this.selectionState.set(this.selectionFor(toolId, drawingId));
  }

  /** Clears the highlight on the previous drawing, paints the new one and tells the owner. */
  private paintSelection(selection: ChartDrawingSelection | null): void {
    const previous = this.highlight;
    this.highlight?.source.drawings?.select(null);
    const highlight =
      selection === null ? null : { source: this.sourceOf(selection.toolId), drawingId: selection.drawingId };
    this.highlight = highlight;
    if (highlight !== null) {
      highlight.source.drawings?.select(highlight.drawingId);
    }
    this.listeners.selectionChanged(selection);
    this.dropLeftEmptyDrawing(previous, selection);
  }

  /**
   * A drawing the selection just left goes when it has nothing to show yet: a draft is kept only while it
   * stays selected. Changing only its flags keeps it, because the selection never left the drawing.
   */
  private dropLeftEmptyDrawing(previous: DrawingHighlight | null, selection: ChartDrawingSelection | null): void {
    if (previous === null || namesHighlighted(selection, previous)) {
      return;
    }
    this.dropDrawingIfEmpty(previous.source.toolId, previous.drawingId);
  }

  /** The drawing operations of one tool; undefined when no such tool is registered or it places no drawings. */
  private drawingsOf(toolId: string): ChartToolDrawings | undefined {
    return this.findSource(toolId)?.drawings;
  }

  private findSource(toolId: string): DrawingSource | undefined {
    return this.sources.find((source) => source.toolId === toolId);
  }

  private sourceOf(toolId: string): DrawingSource {
    const source = this.findSource(toolId);
    if (!source) {
      throw new Error(`Unknown chart tool "${toolId}"`);
    }
    return source;
  }
}
