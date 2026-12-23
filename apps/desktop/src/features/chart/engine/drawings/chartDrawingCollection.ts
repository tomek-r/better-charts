import { samePlainValue } from '../../../../shared/samePlainValue';
import { newChartDrawingId, type ChartDrawingPoint, type ChartToolDrawingRecord } from './drawingRecord';
import type { SettingValues } from '../settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../settings/settingsSchema';
import type {
  ChartDrawingAnchor,
  ChartDrawingFactory,
  ChartDrawingPointRule,
  ChartDrawingRules,
  ChartDrawingShape,
  ChartToolDrawings,
} from './toolDrawings';

/** The check one anchor kind makes of a stored point; keyed by kind, so adding one is one entry here. */
const ANCHOR_HELD: Record<ChartDrawingAnchor, (point: ChartDrawingPoint) => boolean> = {
  time: (point) => point.timeMs !== null,
  price: (point) => point.price !== null,
  timePrice: (point) => point.timeMs !== null && point.price !== null,
};

/** Whether a stored anchor list is the shape one drawing of the tool always carries. */
function pointsHeldByRule(points: readonly ChartDrawingPoint[], rule: ChartDrawingPointRule): boolean {
  const { min, max, anchor } = rule;
  const countHeld = points.length >= min && points.length <= max;
  return countHeld && points.every((point) => ANCHOR_HELD[anchor](point));
}

/** One drawing with the state the collection owns for it. */
export interface ChartDrawingEntry<Drawing extends ChartDrawingShape> {
  readonly id: string;
  /** The drawing as it paints now: a gesture's anchors preview while it drags, else the stored one. */
  readonly drawing: Drawing;
  readonly locked: boolean;
  readonly visible: boolean;
  readonly settings: SettingValues;
  readonly selected: boolean;
}

/** The state a drawing joins the collection with; what is left out starts at the tool's default. */
export interface ChartDrawingStart {
  /** The id the app stored it under; a drawing added without one gets a fresh id. */
  readonly id?: string;
  readonly locked?: boolean;
  readonly visible?: boolean;
  readonly settings?: SettingValues;
}

/** One drawing as the collection keeps it: the lock, the visibility and the settings change in place. */
interface KeptDrawing<Drawing extends ChartDrawingShape> {
  readonly id: string;
  readonly drawing: Drawing;
  locked: boolean;
  visible: boolean;
  settings: SettingValues;
  /** What a settings dialog shows while the user edits; null when no dialog previews this drawing. */
  previewSettings: SettingValues | null;
  /** What a placement gesture paints while the user drags; null when nothing previews other anchors. */
  previewDrawing: Drawing | null;
}

/** The settings a paint pass and a gesture read: the previewed ones while a dialog edits, else the stored ones. */
function shownSettings(kept: Pick<KeptDrawing<ChartDrawingShape>, 'previewSettings' | 'settings'>): SettingValues {
  return kept.previewSettings ?? kept.settings;
}

/** The drawing a paint pass and a hit test read: the previewed anchors while a gesture drags, else the stored ones. */
function shownDrawing<Drawing extends ChartDrawingShape>(kept: KeptDrawing<Drawing>): Drawing {
  return kept.previewDrawing ?? kept.drawing;
}

/** Whether a held drawing carries the id and the very anchors a record names, so an import can keep it alive. */
function holdsAnchorsOf(
  kept: Pick<KeptDrawing<ChartDrawingShape>, 'id' | 'drawing'>,
  record: ChartToolDrawingRecord,
): boolean {
  return kept.id === record.id && samePlainValue(kept.drawing.points(), record.points);
}

/**
 * Everything the drawings of one tool share: the paint order (the last drawing is the topmost), the
 * selection, each drawing's lock, visibility and settings, and the records the app stores. A settings
 * dialog's preview, and the anchors preview a placement gesture shows, paint on the drawing but stay out
 * of the stored records, so a save of anything else never picks them up. What stays with the tool is the
 * gesture that places a drawing, how a drawing paints itself and how it is hit.
 *
 * The settings and the anchors are checked against the tool's own rules, so a stored record the tool
 * could not paint again is dropped before it reaches a drawing.
 */
export class ChartDrawingCollection<Drawing extends ChartDrawingShape> implements ChartToolDrawings {
  /** Paint order: the last drawing sits on top and is the first one a hit test finds. */
  private readonly kept: KeptDrawing<Drawing>[] = [];
  private selectedId: string | null = null;

  constructor(
    private readonly rules: ChartDrawingRules,
    private readonly factory: ChartDrawingFactory<Drawing>,
    private readonly requestRepaint: () => void,
  ) {
    assertUniqueSettingKeys(rules);
  }

  /**
   * Adds a drawing on top of the paint order, unlocked, visible and with the tool's default settings
   * unless the state says otherwise, and answers its id. The drawing hears its visibility at once, so
   * it starts or suspends whatever work it owns.
   */
  add(drawing: Drawing, state: ChartDrawingStart = {}): string {
    const id = this.keep(drawing, state);
    this.requestRepaint();
    return id;
  }

  /** Every drawing, bottom to top, with the state a paint pass or a gesture needs. */
  entries(): readonly ChartDrawingEntry<Drawing>[] {
    return this.kept.map((kept) => ({
      id: kept.id,
      drawing: shownDrawing(kept),
      locked: kept.locked,
      visible: kept.visible,
      settings: shownSettings(kept),
      selected: kept.id === this.selectedId,
    }));
  }

  isLocked(drawingId: string): boolean {
    return this.find(drawingId)?.locked ?? false;
  }

  isVisible(drawingId: string): boolean {
    return this.find(drawingId)?.visible ?? false;
  }

  /** Whether that drawing has nothing to show yet, read from its stored settings; false for an unknown id. */
  isEmpty(drawingId: string): boolean {
    const entry = this.find(drawingId);
    return entry !== undefined && this.rules.isEmptyDrawing?.(entry.settings) === true;
  }

  /** The settings one drawing is shown with, preview included; undefined when the collection holds no such id. */
  settingsShown(drawingId: string): SettingValues | undefined {
    const entry = this.find(drawingId);
    return entry === undefined ? undefined : shownSettings(entry);
  }

  /** Whether that drawing is visible and holds the pane point: the test the chart's stacking order walks. */
  hits(drawingId: string, x: number, y: number): boolean {
    const entry = this.find(drawingId);
    return entry !== undefined && entry.visible && shownDrawing(entry).contains(x, y);
  }

  /** The ids of the drawings, bottom to top: cheap, because the points of a drawing are not read. */
  drawingIds(): readonly string[] {
    return this.kept.map(({ id }) => id);
  }

  /** Reorders the drawings to the given ids, ignoring unknown ones and keeping unlisted ones on top. */
  arrange(drawingIds: readonly string[]): void {
    const listed = drawingIds.flatMap((drawingId) => {
      const entry = this.find(drawingId);
      return entry === undefined ? [] : [entry];
    });
    const listedSet = new Set(listed);
    this.kept.splice(0, this.kept.length, ...listed, ...this.kept.filter((entry) => !listedSet.has(entry)));
    this.requestRepaint();
  }

  /** Paints the highlight on one drawing; an id the collection does not hold clears the selection. */
  select(drawingId: string | null): void {
    const selectedId = drawingId !== null && this.find(drawingId) !== undefined ? drawingId : null;
    if (selectedId === this.selectedId) {
      return;
    }
    this.selectedId = selectedId;
    this.requestRepaint();
  }

  /** Removes one drawing and lets it release what it holds; false when the collection does not hold that id. */
  delete(drawingId: string): boolean {
    const index = this.kept.findIndex((entry) => entry.id === drawingId);
    if (index < 0) {
      return false;
    }
    const [entry] = this.kept.splice(index, 1);
    if (this.selectedId === entry.id) {
      this.selectedId = null;
    }
    entry.previewDrawing?.dispose();
    entry.drawing.dispose();
    this.requestRepaint();
    return true;
  }

  /** A locked drawing ignores edit gestures; false when the collection does not hold that id. */
  setLocked(drawingId: string, locked: boolean): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      entry.locked = locked;
      return true;
    });
  }

  /** Hides or shows one drawing; it hears about a real change only, and a hidden drawing loses the selection. */
  setVisible(drawingId: string, visible: boolean): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      this.applyVisible(entry, visible);
      if (!visible && this.selectedId === entry.id) {
        this.selectedId = null;
      }
      return true;
    });
  }

  /** Replaces one drawing's stored settings with the values the tool's definitions accept, dropping any preview. */
  setSettings(drawingId: string, settings: SettingValues): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      entry.settings = resolveSettingValues(this.rules, settings);
      entry.previewSettings = null;
      this.notifyShownSettings(entry);
      return true;
    });
  }

  /**
   * Shows other settings on one drawing without storing them, so they are never exported: what a settings
   * dialog shows while the user edits. False, with nothing changed, when the collection holds no such id.
   */
  previewSettings(drawingId: string, settings: SettingValues): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      entry.previewSettings = resolveSettingValues(this.rules, settings);
      this.notifyShownSettings(entry);
      return true;
    });
  }

  /**
   * Drops the preview and shows the stored settings again. False, with nothing changed, when the id is
   * unknown or the drawing holds no preview, so a repeated revert changes nothing.
   */
  endSettingsPreview(drawingId: string): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      if (entry.previewSettings === null) {
        return false;
      }
      entry.previewSettings = null;
      this.notifyShownSettings(entry);
      return true;
    });
  }

  /**
   * Shows other anchors on one drawing without storing them, so they are never exported: what a placement
   * gesture paints while the user drags. The preview drawing takes the stored one's visible state and
   * settings, and it replaces any earlier preview. False, with nothing changed, when the collection holds
   * no such id or the tool refuses the anchors.
   */
  previewPoints(drawingId: string, points: readonly ChartDrawingPoint[]): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      const preview = this.restoreHeld(points);
      if (preview === undefined) {
        return false;
      }
      entry.previewDrawing?.dispose();
      entry.previewDrawing = preview;
      preview.settingsChanged?.(shownSettings(entry));
      preview.visibilityChanged(entry.visible);
      return true;
    });
  }

  /**
   * Drops the anchors preview and shows the stored anchors again, letting the preview drawing release what
   * it holds. False, with nothing changed, when the id is unknown or the drawing holds no preview.
   */
  endPointsPreview(drawingId: string): boolean {
    return this.mutateDrawing(drawingId, (entry) => {
      if (entry.previewDrawing === null) {
        return false;
      }
      entry.previewDrawing.dispose();
      entry.previewDrawing = null;
      return true;
    });
  }

  /**
   * Moves a drawing to new anchors: the tool restores a drawing from them and that one takes the old
   * one's place, keeping its id, lock, visibility, settings, selection, paint position and any settings
   * preview. An anchors preview goes with the old drawing, so what is stored is what is moved.
   * False, with nothing changed, when the id is unknown or the tool refuses the anchors.
   */
  setPoints(drawingId: string, points: readonly ChartDrawingPoint[]): boolean {
    const index = this.kept.findIndex((entry) => entry.id === drawingId);
    if (index < 0) {
      return false;
    }
    const drawing = this.restoreHeld(points);
    if (drawing === undefined) {
      return false;
    }
    const { id, locked, visible, settings, previewSettings, previewDrawing, drawing: previous } = this.kept[index];
    const kept = { id, drawing, locked, visible, settings, previewSettings, previewDrawing: null };
    this.kept[index] = kept;
    previewDrawing?.dispose();
    previous.dispose();
    this.notifyShownSettings(kept);
    drawing.visibilityChanged(visible);
    this.requestRepaint();
    return true;
  }

  /** Every drawing as the app stores it, with the stored settings and anchors only: no preview reaches it. */
  exportRecords(): ChartToolDrawingRecord[] {
    return this.kept.map(({ id, drawing, locked, visible, settings }) => ({
      id,
      locked,
      visible,
      settings,
      points: drawing.points(),
    }));
  }

  /**
   * Replaces the whole set; a record whose anchors or settings the tool cannot paint again is dropped. A
   * record whose anchors did not change keeps the drawing the collection already held under its id, so a
   * drawing that owns backend work, such as a volume profile, does not ask for its data again.
   */
  importRecords(records: readonly ChartToolDrawingRecord[]): void {
    const held = this.takeEveryDrawing();
    for (const record of records) {
      this.holdRecord(record, held);
    }
    for (const entry of held) {
      this.disposeKept(entry);
    }
    this.requestRepaint();
  }

  /** Drops every drawing, e.g. when the instrument it was drawn on went away, and the selection with it. */
  clear(): void {
    this.forgetEveryDrawing();
    this.requestRepaint();
  }

  /** Holds one drawing without reporting a repaint, so an import repaints once for the whole set. */
  private keep(drawing: Drawing, state: ChartDrawingStart): string {
    const kept: KeptDrawing<Drawing> = {
      id: state.id ?? newChartDrawingId(),
      drawing,
      locked: state.locked ?? false,
      visible: state.visible ?? true,
      settings: this.resolvedSettings(state.settings),
      previewSettings: null,
      previewDrawing: null,
    };
    this.kept.push(kept);
    drawing.settingsChanged?.(kept.settings);
    drawing.visibilityChanged(kept.visible);
    return kept.id;
  }

  /**
   * Holds one imported record: the drawing the collection held under its id again when it paints the
   * record's anchors, else a drawing the tool restores from them.
   */
  private holdRecord(record: ChartToolDrawingRecord, held: KeptDrawing<Drawing>[]): void {
    const index = held.findIndex((entry) => holdsAnchorsOf(entry, record));
    if (index < 0) {
      this.holdRestored(record);
      return;
    }
    const [live] = held.splice(index, 1);
    this.keepHeldAgain(live, record);
  }

  /** Holds one record the collection could not keep alive, restored from anchors the tool may refuse. */
  private holdRestored(record: ChartToolDrawingRecord): void {
    const drawing = this.restoreHeld(record.points);
    if (drawing === undefined) {
      return;
    }
    this.keep(drawing, record);
  }

  /**
   * Holds a drawing the collection already kept under the record's id: its previews go, so what it paints
   * is the record, and it hears only the settings and the visibility it was not already painting.
   */
  private keepHeldAgain(kept: KeptDrawing<Drawing>, record: ChartToolDrawingRecord): void {
    const paintedSettings = shownSettings(kept);
    kept.previewDrawing?.dispose();
    kept.previewDrawing = null;
    kept.previewSettings = null;
    kept.locked = record.locked ?? false;
    kept.settings = this.resolvedSettings(record.settings);
    if (!samePlainValue(paintedSettings, kept.settings)) {
      kept.drawing.settingsChanged?.(kept.settings);
    }
    // The visibility goes last, so a drawing shown again starts its work with the settings the record carries.
    this.applyVisible(kept, record.visible ?? true);
    this.kept.push(kept);
  }

  /** The settings a stored record or a start state resolves to: the tool's upgrade first, then the definitions. */
  private resolvedSettings(storedSettings: ChartDrawingStart['settings']): SettingValues {
    return resolveSettingValues(this.rules, this.upgradedSettings(storedSettings));
  }

  /**
   * The settings a stored record carries after the tool's upgrade: the shape an older version of the tool
   * wrote, turned into the current one before it is resolved. A record without settings, or a tool without
   * an upgrade, passes through unchanged.
   */
  private upgradedSettings(storedSettings: ChartDrawingStart['settings']): ChartDrawingStart['settings'] {
    const upgrade = this.rules.upgradeSettings;
    if (upgrade === undefined || storedSettings === undefined) {
      return storedSettings;
    }
    return upgrade(storedSettings);
  }

  /** Takes every drawing out of the collection and forgets the selection, without disposing of them yet. */
  private takeEveryDrawing(): KeptDrawing<Drawing>[] {
    this.selectedId = null;
    return this.kept.splice(0, this.kept.length);
  }

  /** Drops every drawing and the previews they hold, letting each release what it owns. */
  private forgetEveryDrawing(): void {
    for (const entry of this.takeEveryDrawing()) {
      this.disposeKept(entry);
    }
  }

  /** Lets one drawing, and the preview painting over it, release what they own. */
  private disposeKept(kept: KeptDrawing<Drawing>): void {
    kept.previewDrawing?.dispose();
    kept.drawing.dispose();
  }

  /** Tells a drawing, and the preview painting over it, their visibility, when it really changed. */
  private applyVisible(kept: KeptDrawing<Drawing>, visible: boolean): void {
    if (kept.visible === visible) {
      return;
    }
    kept.visible = visible;
    kept.drawing.visibilityChanged(visible);
    kept.previewDrawing?.visibilityChanged(visible);
  }

  /** Tells the drawing, and the preview painting over it, the settings they are shown with. */
  private notifyShownSettings(kept: KeptDrawing<Drawing>): void {
    const settings = shownSettings(kept);
    kept.drawing.settingsChanged?.(settings);
    kept.previewDrawing?.settingsChanged?.(settings);
  }

  /**
   * Applies one change to the drawing the collection holds under that id and repaints once it took. A change
   * the collection refuses answers false and repaints nothing.
   */
  private mutateDrawing(drawingId: string, change: (entry: KeptDrawing<Drawing>) => boolean): boolean {
    const entry = this.find(drawingId);
    if (entry === undefined || !change(entry)) {
      return false;
    }
    this.requestRepaint();
    return true;
  }

  /** The drawing the tool restores from anchors that follow its rules; undefined when it holds none or refuses them. */
  private restoreHeld(points: readonly ChartDrawingPoint[]): Drawing | undefined {
    return pointsHeldByRule(points, this.rules.points) ? this.factory.restore(points) : undefined;
  }

  private find(drawingId: string): KeptDrawing<Drawing> | undefined {
    return this.kept.find((entry) => entry.id === drawingId);
  }
}
