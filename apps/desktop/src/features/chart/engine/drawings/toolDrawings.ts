import type { ChartDrawingPoint, ChartToolDrawingRecord } from './drawingRecord';
import type { SettingInputDefinition, SettingValues } from '../settings/settingInputs';
import type { SettingStyleDefinition } from '../settings/settingStyles';

/**
 * A drawing of one tool, seen by the engine's shared drawing core: the anchors it stores and the
 * three things only its own tool can answer. Everything drawings have in common (ids, paint order,
 * selection, lock, visibility, settings, the stored records) belongs to `ChartDrawingCollection`,
 * so a tool implements this and nothing else.
 */
export interface ChartDrawingShape {
  /** The anchors the app stores, in paint order. */
  points(): ChartDrawingPoint[];
  /** Whether the pane point, in CSS px, is on this drawing. */
  contains(x: number, y: number): boolean;
  /**
   * The drawing was hidden or shown. A drawing that owns backend work starts or stops it here; the
   * state that made it hidden, and the paint order, stay with the collection.
   */
  visibilityChanged(visible: boolean): void;
  /**
   * The drawing's resolved settings (inputs and flattened styles) were given or replaced. It is told
   * before its first visibility, so a drawing that owns backend work starts it with the right inputs;
   * a drawing whose settings only change how it paints omits the member.
   */
  settingsChanged?(settings: SettingValues): void;
  /** The drawing goes away: release everything it still holds. */
  dispose(): void;
}

/** How a tool turns stored anchors back into one of its drawings. */
export interface ChartDrawingFactory<Drawing extends ChartDrawingShape> {
  /** The drawing these anchors name, or undefined when they are not one of this tool's drawings. */
  restore(points: readonly ChartDrawingPoint[]): Drawing | undefined;
}

/** What one anchor of a drawing must carry. */
export type ChartDrawingAnchor = 'time' | 'price' | 'timePrice';

/**
 * How many anchors one drawing of a tool has, and what each of them must carry: a time, a price, or
 * both. A tool whose drawings carry no time, price or pair of them cannot be stored or restored.
 */
export interface ChartDrawingPointRule {
  readonly min: number;
  readonly max: number;
  readonly anchor: ChartDrawingAnchor;
  /**
   * How the tool's times are edited in the Coordinates tab: as a UTC date and time of day, or as the
   * whole slot of the loaded bars, which is how MT5 names a point. Omitted reads as `'dateTime'`, the
   * clock the chart's time axis and the drawings placed before this choice share.
   */
  readonly timeCoordinate?: 'dateTime' | 'bar';
  /** Set to `'hidden'` when the settings dialog shows no Coordinates tab; omitted shows it. */
  readonly coordinates?: 'hidden';
}

/** What a tool declares about its drawings: the settings each one carries and the anchors it holds. */
export interface ChartDrawingRules {
  readonly inputs: readonly SettingInputDefinition[];
  /** The Style tab's settings, stored beside the inputs; omitted means the drawings have none. */
  readonly styles?: readonly SettingStyleDefinition[];
  /**
   * Turns the settings an older version of the tool stored into the current shape, before they are
   * resolved: how a tool that renamed or restructured its settings keeps the drawings the app saved with
   * the old ones. Omitted when the tool's stored settings have never changed shape. Must be idempotent on
   * settings that are already current, because it runs on every load, and must not change `stored`.
   */
  readonly upgradeSettings?: (stored: SettingValues) => SettingValues;
  readonly points: ChartDrawingPointRule;
  /**
   * Whether settings leave a drawing with nothing to show yet: an empty drawing is a draft that is never
   * saved and goes away when it loses the selection. Omitted: no drawing of the tool is ever empty.
   */
  readonly isEmptyDrawing?: (settings: SettingValues) => boolean;
}

/**
 * The drawing operations of one tool, and the only way the tool set reaches drawings: hit tests, the
 * selection, the user's edits and the records the app saves. A tool that places no drawings omits
 * the member entirely, so every operation on it is a no-op.
 */
export interface ChartToolDrawings {
  /** Whether that drawing is visible and holds the pane point; an unknown or hidden drawing never does. */
  hits(drawingId: string, x: number, y: number): boolean;
  /** Every id of this tool, bottom to top: the order the chart's stacking order heals itself against. */
  drawingIds(): readonly string[];
  /**
   * Reorders the drawings to the given ids, bottom to top, which keeps the tool's own order (e.g.
   * which of two overlapping handles a press grabs) in step with the chart's stacking order. Unknown
   * ids are ignored, and drawings the list leaves out keep their relative order at the top.
   */
  arrange(drawingIds: readonly string[]): void;
  /** Paints the highlight on the given drawing; null means none of this tool's drawings is selected. */
  select(drawingId: string | null): void;
  /** Removes one drawing; false when the tool has no drawing with that id. */
  delete(drawingId: string): boolean;
  /** A locked drawing ignores edit gestures; false when the tool has no drawing with that id. */
  setLocked(drawingId: string, locked: boolean): boolean;
  /** A hidden drawing is neither painted nor hit; false when the tool has no drawing with that id. */
  setVisible(drawingId: string, visible: boolean): boolean;
  /** Whether the drawing is painted; false when the tool has no drawing with that id. */
  isVisible(drawingId: string): boolean;
  /**
   * Whether the drawing has nothing to show yet, as its tool reads its stored settings; false when the
   * tool has no drawing with that id. An empty drawing is a draft: never saved, gone when deselected.
   */
  isEmpty(drawingId: string): boolean;
  /**
   * The settings this drawing is shown with, which is what a paint pass reads: the ones a settings dialog
   * previews while it edits, else the stored ones. Undefined when the tool has no drawing with that id.
   */
  settingsShown(drawingId: string): SettingValues | undefined;
  /** Replaces one drawing's stored settings, dropping any preview; false when the tool has no such drawing. */
  setSettings(drawingId: string, settings: SettingValues): boolean;
  /**
   * Shows other settings on one drawing without storing them, so a later save of any drawing cannot pick
   * them up: what a settings dialog shows while the user edits. False when the tool has no such drawing.
   */
  previewSettings(drawingId: string, settings: SettingValues): boolean;
  /**
   * Drops a settings preview and shows the stored settings again; false when the tool has no such drawing
   * or the drawing holds no preview.
   */
  endSettingsPreview(drawingId: string): boolean;
  /**
   * Shows other anchors on one drawing without storing them, so a later save of any drawing keeps the
   * placed ones: what a placement gesture paints while the user drags. False when the tool has no such
   * drawing or the anchors are not of this tool's shape.
   */
  previewPoints(drawingId: string, points: readonly ChartDrawingPoint[]): boolean;
  /**
   * Drops an anchors preview and shows the stored anchors again; false when the tool has no such drawing
   * or the drawing holds no preview.
   */
  endPointsPreview(drawingId: string): boolean;
  /**
   * Moves one drawing to new anchors, keeping its id, flags, settings, selection and paint position;
   * false when the tool has no such drawing or does not accept the anchors.
   */
  setPoints(drawingId: string, points: readonly ChartDrawingPoint[]): boolean;
  /** Every drawing of this tool, for the app to save. */
  exportRecords(): ChartToolDrawingRecord[];
  /**
   * Replaces every drawing of the tool. The anchors and the settings are validated against the tool's
   * rules and invalid records are dropped; nothing is reported through the host, because nothing was
   * placed.
   */
  importRecords(records: readonly ChartToolDrawingRecord[]): void;
  /** Drops every drawing, e.g. when the instrument it was drawn on went away. */
  clear(): void;
}
