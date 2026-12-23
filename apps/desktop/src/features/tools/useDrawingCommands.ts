import { useMemo } from 'react';
import type { ChartDrawings } from '../chart/engine/drawings/chartDrawings';
import { newChartDrawingId, type ChartDrawingRecord } from '../chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { useLatestSettings } from '../indicators/useIndicatorCommands';
import {
  paneRows,
  visualOrderTargetIndex,
  type PricePaneRow,
  type PricePaneVisualOrderDirection,
} from '../object-tree/pricePaneRows';
import { useMovePricePaneRow } from '../object-tree/useMovePricePaneRow';
import type { DrawingRecordAction } from './chartToolPlugin';

/**
 * Where a drawing moves among the rows of its own pane: to the front or the back of its own side of the pane's
 * baseline, or one row toward them, past the indicators and the other drawings alike.
 */
export type DrawingVisualOrderDirection = PricePaneVisualOrderDirection;

/** The commands one drawing takes, bound to it. Each does nothing while no chart is mounted. */
export interface DrawingCommands {
  readonly select: () => void;
  readonly setLocked: (locked: boolean) => void;
  readonly setVisible: (visible: boolean) => void;
  /** Removes the drawing, even when it is locked; false when it removed nothing. */
  readonly remove: () => boolean;
  /** Merges new settings into the ones the drawing is shown with, as a quick-style button edits them. */
  readonly setSettings: (updates: SettingValues) => void;
  /** Shows new settings on the drawing without saving them, as the inline text editor previews every key. */
  readonly previewSettings: (updates: SettingValues) => void;
  /** Drops the preview of the drawing's settings, so it shows the stored ones again. */
  readonly endSettingsPreview: () => void;
  /** Drops the drawing when it has nothing to show yet, as the end of a text edit does; false when it kept it. */
  readonly dropIfEmpty: () => boolean;
  /** The settings the drawing is shown with; undefined while the chart holds no such drawing. */
  readonly currentSettings: () => SettingValues | undefined;
  /**
   * Opens the editor on the drawing's next text, or on its previous one for a step of -1, after the text
   * `textKey` names; a drawing that holds one text alone ignores it.
   */
  readonly editNextText: (textKey: string, step: 1 | -1) => void;
  /**
   * Moves the drawing among all its pane's rows on its own side of the bars, past the indicators and the other
   * drawings alike; a command that cannot move it does nothing.
   */
  readonly moveVisualOrder: (direction: DrawingVisualOrderDirection) => void;
  /** Copies the drawing over itself and selects the copy, which the app then saves. */
  readonly clone: () => void;
  /**
   * Replaces the drawing with the record the action turns it into, at the drawing's own place in the
   * list, and selects that replacement; false while the action cannot turn the drawing, which changes
   * nothing at all.
   */
  readonly replaceRecord: (action: DrawingRecordAction) => boolean;
}

/** The settings one drawing is shown with; undefined while the chart holds no such drawing. */
function shownSettingsOf(
  drawings: ChartDrawings | undefined,
  toolId: string,
  drawingId: string,
): SettingValues | undefined {
  const shown = drawings?.shownDrawingSettings() ?? [];
  return shown.find((candidate) => candidate.toolId === toolId && candidate.id === drawingId)?.settings;
}

/**
 * Applies new settings to one drawing through `apply`, merged into the settings the drawing is shown with, as
 * a quick-style button writes them and the inline text editor previews them.
 */
function applyShownSettings(
  drawings: ChartDrawings | undefined,
  toolId: string,
  drawingId: string,
  updates: SettingValues,
  apply: (drawings: ChartDrawings, settings: SettingValues) => void,
): void {
  if (drawings === undefined) {
    return;
  }
  apply(drawings, { ...(shownSettingsOf(drawings, toolId, drawingId) ?? {}), ...updates });
}

/** Whether a row of a pane holds that drawing: ids repeat across tools, so both halves must match. */
function isDrawingRow(row: PricePaneRow, toolId: string, drawingId: string): boolean {
  if (row.kind !== 'layer') {
    return false;
  }
  const { layer } = row;
  return layer.kind === 'drawing' && layer.record.toolId === toolId && layer.record.id === drawingId;
}

/** The one exported record that both halves of a drawing's id name: ids repeat across tools. */
function recordOf(
  records: readonly ChartDrawingRecord[],
  toolId: string,
  drawingId: string,
): ChartDrawingRecord | undefined {
  return records.find((record) => record.toolId === toolId && record.id === drawingId);
}

/** The chart's drawings, the records they export and the one record these commands are bound to. */
interface BoundDrawing {
  readonly drawings: ChartDrawings;
  readonly records: readonly ChartDrawingRecord[];
  readonly record: ChartDrawingRecord;
}

/** Reads the chart's drawings and the record these commands are bound to; undefined while it holds none. */
function boundDrawingOf(
  drawings: ChartDrawings | undefined,
  toolId: string,
  drawingId: string,
): BoundDrawing | undefined {
  const records = drawings?.exportRecords() ?? [];
  const record = recordOf(records, toolId, drawingId);
  if (drawings === undefined || record === undefined) {
    return undefined;
  }
  return { drawings, records, record };
}

/**
 * Stores a replaced record list and saves it once. A replace stores silently, as an import does, so a
 * command the user gave says so itself.
 */
function saveRecords(drawings: ChartDrawings, records: ChartDrawingRecord[]): void {
  drawings.replaceRecords(records);
  drawings.drawingsChanged();
}

/** Commands for one drawing of the chart, for the floating toolbar and the object tree rows alike. */
export function useDrawingCommands(toolId: string, drawingId: string): DrawingCommands {
  const { chart } = useChartResources();
  const movePricePaneRow = useMovePricePaneRow();
  const latestSettings = useLatestSettings();
  return useMemo(
    () => ({
      select: () => {
        chart.current?.drawings.select(toolId, drawingId);
      },
      setLocked: (locked) => {
        chart.current?.drawings.setLocked(toolId, drawingId, locked);
      },
      setVisible: (visible) => {
        chart.current?.drawings.setVisible(toolId, drawingId, visible);
      },
      remove: () => chart.current?.drawings.delete(toolId, drawingId) ?? false,
      setSettings: (updates) => {
        applyShownSettings(chart.current?.drawings, toolId, drawingId, updates, (drawings, settings) => {
          drawings.setSettings(toolId, drawingId, settings);
        });
      },
      previewSettings: (updates) => {
        applyShownSettings(chart.current?.drawings, toolId, drawingId, updates, (drawings, settings) => {
          drawings.previewSettings(toolId, drawingId, settings);
        });
      },
      endSettingsPreview: () => {
        chart.current?.drawings.endSettingsPreview(toolId, drawingId);
      },
      dropIfEmpty: () => chart.current?.drawings.dropIfEmpty(toolId, drawingId) ?? false,
      currentSettings: () => shownSettingsOf(chart.current?.drawings, toolId, drawingId),
      editNextText: (textKey, step) => {
        chart.current?.drawings.editNextText(toolId, drawingId, textKey, step);
      },
      moveVisualOrder: (direction) => {
        const layers = chart.current?.drawings.layerList() ?? [];
        const layer = layers.find(
          (entry) => entry.kind === 'drawing' && entry.record.toolId === toolId && entry.record.id === drawingId,
        );
        const paneId = layer?.kind === 'drawing' ? layer.record.paneId : undefined;
        const rows = paneRows(layers, latestSettings.current.indicators, paneId);
        const index = rows.findIndex((row) => isDrawingRow(row, toolId, drawingId));
        if (index < 0) {
          return;
        }
        const targetIndex = visualOrderTargetIndex(rows, index, direction);
        if (targetIndex !== undefined) {
          movePricePaneRow(index, targetIndex, paneId);
        }
      },
      clone: () => {
        const bound = boundDrawingOf(chart.current?.drawings, toolId, drawingId);
        if (bound === undefined) {
          return;
        }
        const cloneId = newChartDrawingId();
        // The copy keeps the source's anchors, flags and side of the bars, so it stacks over it.
        saveRecords(bound.drawings, [...bound.records, { ...bound.record, id: cloneId }]);
        bound.drawings.select(toolId, cloneId);
      },
      replaceRecord: (action) => {
        const bound = boundDrawingOf(chart.current?.drawings, toolId, drawingId);
        if (bound === undefined) {
          return false;
        }
        const replacement = action.apply(bound.record);
        if (replacement === undefined) {
          return false;
        }
        // The replacement keeps the drawing's own place in the list, so its paint order does not change.
        const records = bound.records.map((record) => (record === bound.record ? replacement : record));
        saveRecords(bound.drawings, records);
        bound.drawings.select(replacement.toolId, replacement.id);
        return true;
      },
    }),
    [chart, toolId, drawingId, movePricePaneRow, latestSettings],
  );
}
