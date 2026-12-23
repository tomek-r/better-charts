import type { ChartDrawingPoint, ChartDrawingRecord, ChartDrawingSelection } from './drawingRecord';
import type { DrawingTimeframeVisibility } from './timeframeVisibility';
import type { DrawingStackEntry, DrawingZOrder } from './drawingStack';
import type { SettingValues } from '../settings/settingInputs';
import { Listeners } from '../surface/listeners';

/** What removing every drawing of the chart asks: whether the locked ones go too. */
export interface DeleteDrawingsOptions {
  readonly includeLocked: boolean;
}

/** The drawing commands the class needs; the tool set implements them, so drawings never import the tool set. */
export interface ChartDrawingCommands {
  selectedDrawing(): ChartDrawingSelection | null;
  selectDrawing(toolId: string, drawingId: string): void;
  clearSelection(): void;
  deleteDrawing(toolId: string, drawingId: string): boolean;
  deleteDrawings(options: DeleteDrawingsOptions): boolean;
  /** Removes one drawing when it has nothing to show yet; false when it has something to show or does not exist. */
  dropDrawingIfEmpty(toolId: string, drawingId: string): boolean;

  deleteDrawingsOn(paneId: string): boolean;
  /** The decimals of the indicator pane a drawing sits on; undefined for a drawing on the price pane. */
  ownPaneDigits(toolId: string, drawingId: string): number | undefined;
  setDrawingLocked(toolId: string, drawingId: string, locked: boolean): void;
  /** Locks or unlocks every drawing of every tool against pointer edits. */
  setAllLocked(locked: boolean): void;
  /**
   * Hides or shows every drawing of every tool from paint and pointer at once, leaving each drawing's own
   * visible flag as it was.
   */
  setAllHidden(hidden: boolean): void;
  setDrawingVisible(toolId: string, drawingId: string, visible: boolean): void;
  setDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void;
  /** Asks a tool to open the editor on the text block one step after the one `textKey` names. */
  editNextText(toolId: string, drawingId: string, textKey: string, step: 1 | -1): void;
  previewDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void;
  endDrawingSettingsPreview(toolId: string, drawingId: string): void;
  /**
   * Shows other anchors on one drawing, which is what a placement gesture paints while it drags. Optional,
   * because a host that cannot restore a drawing from other anchors paints the stored ones instead.
   */
  previewDrawingPoints?(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): void;
  /** Drops an anchors preview and shows the stored anchors again; optional beside `previewDrawingPoints`. */
  endDrawingPointsPreview?(toolId: string, drawingId: string): void;
  setDrawingTimeframeVisibility(toolId: string, drawingId: string, visibility: DrawingTimeframeVisibility): void;
  setDrawingPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): boolean;
  exportDrawings(): ChartDrawingRecord[];
  /** The settings each drawing is shown with, a settings dialog's preview included; never what is saved. */
  shownDrawingSettings(): ShownDrawingSettings[];
  replaceDrawings(records: readonly ChartDrawingRecord[]): void;
  drawingStack(): readonly DrawingStackEntry[];
  /** Sets the height of drawings in the price pane's shared order, which they share with the indicators. */
  setDrawingZOrders(heights: readonly DrawingZOrder[]): void;
}

/** One drawing's shown settings: a settings dialog's preview while it edits, else the stored ones. */
export interface ShownDrawingSettings {
  readonly toolId: string;
  readonly id: string;
  readonly settings: SettingValues;
}

/**
 * One row of the object tree: a drawing with its saved record, or the price bars the drawings above
 * and below it stack around.
 */
export type ChartLayerEntry =
  { readonly kind: 'drawing'; readonly record: ChartDrawingRecord } | { readonly kind: 'bars' };

/** The bars row, shared: it carries no state, so one object serves every list. */
const BARS_LAYER_ENTRY: ChartLayerEntry = { kind: 'bars' };

/**
 * The chart's drawings as the app sees them: the selection, the user's commands on it, the layering
 * of the drawings around the price bars, and the saved records. Every command that changes what is
 * painted repaints, and every change of the drawing set drops the cached list an object tree reads.
 */
export class ChartDrawings {
  private readonly selectionListeners = new Listeners<[ChartDrawingSelection | null]>();
  private readonly changeListeners = new Listeners<[]>();
  private readonly layerListeners = new Listeners<[]>();
  /** The list handed out until the drawings may have changed: an external store compares snapshots by identity. */
  private cachedLayerList: readonly ChartLayerEntry[] | null = null;

  constructor(
    private readonly commands: ChartDrawingCommands,
    private readonly repaint: () => void,
  ) {}

  /**
   * The user picked another drawing or cleared the selection; null means nothing is selected.
   * Answers the function that stops listening again.
   */
  subscribeSelection(listener: (selection: ChartDrawingSelection | null) => void): () => void {
    return this.selectionListeners.add(listener);
  }

  /**
   * A committed drawing was created, edited, deleted or restacked: the app saves the drawing set
   * again. Answers the function that stops listening again.
   */
  subscribeChanges(listener: () => void): () => void {
    return this.changeListeners.add(listener);
  }

  /**
   * The layer list is about to read differently, so an object tree re-reads it. Answers the
   * function that stops listening again.
   */
  subscribeLayerList(listener: () => void): () => void {
    return this.layerListeners.add(listener);
  }

  /** The tool set reports the selection it painted: repaint it, then let the app hear about it. */
  selectionChanged(selection: ChartDrawingSelection | null): void {
    this.repaint();
    this.selectionListeners.emit(selection);
  }

  /** A drawing changed through the chart: the app saves the set again and the layer list is re-read. */
  drawingsChanged(): void {
    this.invalidateLayerList();
    this.changeListeners.emit();
  }

  /** The drawing set was replaced wholesale (an import, a reset): the list is re-read, but nothing is saved. */
  drawingsReplaced(): void {
    this.invalidateLayerList();
  }

  /** The drawing the user has selected, or null. */
  selected(): ChartDrawingSelection | null {
    return this.commands.selectedDrawing();
  }

  /**
   * Every layer of the chart, topmost first, which is the order an object tree prints them in: the
   * drawings around the price bars, each with its saved record. The same array until the drawings
   * change, because an external store compares snapshots by identity.
   */
  layerList(): readonly ChartLayerEntry[] {
    const cached = this.cachedLayerList;
    if (cached !== null) {
      return cached;
    }
    const layers = this.buildLayerList();
    this.cachedLayerList = layers;
    return layers;
  }

  /** Selects one drawing of any tool, hidden or not, as a click in the object tree does. */
  select(toolId: string, drawingId: string): void {
    this.commands.selectDrawing(toolId, drawingId);
    this.repaint();
  }

  /** Drops the drawing selection, as selecting an indicator does: the chart selects one object at a time. */
  clearSelection(): void {
    this.commands.clearSelection();
  }

  /** Removes one drawing of any tool, even when it is locked; false when it removed nothing. */
  delete(toolId: string, drawingId: string): boolean {
    return this.repaintIfRemoved(this.commands.deleteDrawing(toolId, drawingId));
  }

  /** Removes one drawing of any tool when it has nothing to show yet; false when it kept it. */
  dropIfEmpty(toolId: string, drawingId: string): boolean {
    return this.repaintIfRemoved(this.commands.dropDrawingIfEmpty(toolId, drawingId));
  }

  /** Removes every drawing of one indicator's own pane, as removing that indicator does. */
  deleteOnPane(paneId: string): void {
    if (this.commands.deleteDrawingsOn(paneId)) {
      this.repaint();
    }
  }

  /**
   * Removes every drawing of the chart, leaving the locked ones unless asked; false when it removed nothing.
   * The chart repaints, since what it draws may have changed.
   */
  deleteAll(options: DeleteDrawingsOptions): boolean {
    if (!this.commands.deleteDrawings(options)) {
      return false;
    }
    this.repaint();
    return true;
  }

  /** The decimals of the indicator pane a drawing sits on; undefined for a drawing on the price pane. */
  ownPaneDigits(toolId: string, drawingId: string): number | undefined {
    return this.commands.ownPaneDigits(toolId, drawingId);
  }

  /** Removes the selected drawing only, even when it is locked; false when nothing is selected. */
  deleteSelected(): boolean {
    const selection = this.selected();
    return selection !== null && this.delete(selection.toolId, selection.drawingId);
  }

  /** Locks or unlocks one drawing of any tool, which then ignores edit gestures or accepts them again. */
  setLocked(toolId: string, drawingId: string, locked: boolean): void {
    this.commands.setDrawingLocked(toolId, drawingId, locked);
    this.repaint();
  }

  /** Locks or unlocks the selected drawing, which then ignores edit gestures or accepts them again. */
  setSelectedLocked(locked: boolean): void {
    const selection = this.selected();
    if (selection !== null) {
      this.setLocked(selection.toolId, selection.drawingId, locked);
    }
  }

  /**
   * Locks or unlocks every drawing of every tool; switching the lock on cancels any edit gesture in
   * progress. The lock changes nothing a drawing paints, so nothing is repainted.
   */
  setAllLocked(locked: boolean): void {
    this.commands.setAllLocked(locked);
  }

  /**
   * Hides or shows every drawing of every tool at once, from paint and pointer, leaving each drawing's own
   * visible flag as it was; the chart repaints, since what it draws may have changed.
   */
  setAllHidden(hidden: boolean): void {
    this.commands.setAllHidden(hidden);
    this.repaint();
  }

  /** Hides or shows one drawing of any tool; a hidden drawing is neither painted nor hit. */
  setVisible(toolId: string, drawingId: string, visible: boolean): void {
    this.commands.setDrawingVisible(toolId, drawingId, visible);
    this.repaint();
  }

  setSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    this.commands.setDrawingSettings(toolId, drawingId, settings);
    this.repaint();
  }

  /**
   * Asks the tool of that drawing to edit the text block one step after the one `textKey` names, 1 for the
   * next block and -1 for the previous one; the tool drops it for an unknown, hidden or locked drawing.
   */
  editNextText(toolId: string, drawingId: string, textKey: string, step: 1 | -1): void {
    this.commands.editNextText(toolId, drawingId, textKey, step);
  }

  /**
   * Shows other settings on one drawing of any tool without saving them, which is what a settings dialog
   * previews while the user edits; nothing is reported as a change, so the stored set stays as it was.
   */
  previewSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    this.commands.previewDrawingSettings(toolId, drawingId, settings);
    this.repaint();
  }

  /**
   * Puts the stored settings back on one drawing of any tool, dropping a preview: what closing a settings
   * dialog without OK does. Nothing is reported as a change, so the stored set stays as it was.
   */
  endSettingsPreview(toolId: string, drawingId: string): void {
    this.commands.endDrawingSettingsPreview(toolId, drawingId);
    this.repaint();
  }

  /**
   * Shows other anchors on one drawing of any tool without saving them, which is what a placement gesture
   * paints while the user drags; nothing is reported as a change, so the stored set stays as it was.
   */
  previewPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): void {
    this.commands.previewDrawingPoints?.(toolId, drawingId, points);
    this.repaint();
  }

  /**
   * Puts the stored anchors back on one drawing of any tool, dropping a preview: what ends a placement
   * gesture. Nothing is reported as a change, so the stored set stays as it was.
   */
  endPointsPreview(toolId: string, drawingId: string): void {
    this.commands.endDrawingPointsPreview?.(toolId, drawingId);
    this.repaint();
  }

  /** Sets on which timeframes one drawing of any tool paints; the drawing keeps its own visible flag. */
  setTimeframeVisibility(toolId: string, drawingId: string, visibility: DrawingTimeframeVisibility): void {
    this.commands.setDrawingTimeframeVisibility(toolId, drawingId, visibility);
    this.repaint();
  }

  /** Moves one drawing of any tool to new anchors; false when it has no such drawing or refuses them. */
  setPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): boolean {
    const accepted = this.commands.setDrawingPoints(toolId, drawingId, points);
    this.repaint();
    return accepted;
  }

  /**
   * Sets the height of drawings in the price pane's shared order, which is what a move of the indicators or of
   * another tool leaves behind. The chart repaints, since the order it paints them in may have changed.
   */
  setZOrders(heights: readonly DrawingZOrder[]): void {
    this.commands.setDrawingZOrders(heights);
    this.repaint();
  }

  exportRecords(): ChartDrawingRecord[] {
    return this.commands.exportDrawings();
  }

  /**
   * The settings each drawing is shown with, a settings dialog's preview included, in the chart's order.
   * `exportRecords` keeps the stored ones, which is what the app saves.
   */
  shownDrawingSettings(): ShownDrawingSettings[] {
    return this.commands.shownDrawingSettings();
  }

  replaceRecords(records: readonly ChartDrawingRecord[]): void {
    this.commands.replaceDrawings(records);
    this.invalidateLayerList();
    this.repaint();
  }

  /** The stack from the top down, each drawing entry carrying the record the app saved for it. */
  private buildLayerList(): readonly ChartLayerEntry[] {
    const records = this.exportRecords();
    const topFirst = [...this.commands.drawingStack()].reverse();
    return topFirst.flatMap<ChartLayerEntry>((entry) => {
      if (entry.kind === 'bars') {
        return [BARS_LAYER_ENTRY];
      }
      const { toolId, drawingId } = entry.ref;
      const record = records.find((candidate) => candidate.toolId === toolId && candidate.id === drawingId);
      return record === undefined ? [] : [{ kind: 'drawing', record }];
    });
  }

  /** The drawings may have changed: drop the cached list and let its readers read it again. */
  private invalidateLayerList(): void {
    this.cachedLayerList = null;
    this.layerListeners.emit();
  }

  /** Repaints when the command removed a drawing, and answers whether it did. */
  private repaintIfRemoved(removed: boolean): boolean {
    if (!removed) {
      return false;
    }
    this.repaint();
    return true;
  }
}
