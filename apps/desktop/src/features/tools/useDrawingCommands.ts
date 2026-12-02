import { useMemo } from 'react';
import type { ChartDrawings, ChartLayerEntry } from '../chart/engine/drawings/chartDrawings';
import { newChartDrawingId } from '../chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import { useChartResources } from '../chart/ChartWorkspaceProvider';

/** Where a drawing moves in the chart's paint order: over every drawing, one step, or under them. */
export type DrawingVisualOrderDirection = 'front' | 'forward' | 'backward' | 'back';

/** The commands one drawing takes, bound to it. Each does nothing while no chart is mounted. */
export interface DrawingCommands {
  readonly select: () => void;
  readonly setLocked: (locked: boolean) => void;
  readonly setVisible: (visible: boolean) => void;
  /** Removes the drawing, even when it is locked; false when it removed nothing. */
  readonly remove: () => boolean;
  /** Merges new settings into the ones the drawing is shown with, as a quick-style button edits them. */
  readonly setSettings: (updates: SettingValues) => void;
  /** The settings the drawing is shown with; undefined while the chart holds no such drawing. */
  readonly currentSettings: () => SettingValues | undefined;
  /** Moves the drawing within its own side of the price bars; a command that cannot move it does nothing. */
  readonly moveVisualOrder: (direction: DrawingVisualOrderDirection) => void;
  /** Copies the drawing over itself and selects the copy, which the app then saves. */
  readonly clone: () => void;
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
 * One drawing's place in the chart's layer list, and the first and last index of the side of the price
 * bars it belongs to. The list counts topmost first, so index 0 is the front and the list's last index
 * the back.
 */
interface DrawingSegment {
  readonly index: number;
  readonly first: number;
  readonly last: number;
}

/** Where the drawing sits among the topmost-first layers; undefined when the list holds no such drawing. */
function segmentOf(layers: readonly ChartLayerEntry[], toolId: string, drawingId: string): DrawingSegment | undefined {
  const index = layers.findIndex(
    (layer) => layer.kind === 'drawing' && layer.record.toolId === toolId && layer.record.id === drawingId,
  );
  if (index < 0) {
    return undefined;
  }
  const marker = layers.findIndex((layer) => layer.kind === 'bars');
  // The list counts topmost first, so the entries before the bars marker paint over the candles.
  if (marker < 0 || index < marker) {
    return { index, first: 0, last: marker < 0 ? layers.length - 1 : marker - 1 };
  }
  return { index, first: marker + 1, last: layers.length - 1 };
}

/** The index a paint-order command moves the drawing to, kept on its own side of the bars. */
function visualOrderTarget(segment: DrawingSegment, direction: DrawingVisualOrderDirection): number {
  if (direction === 'front') {
    return segment.first;
  }
  if (direction === 'back') {
    return segment.last;
  }
  // The list counts topmost first, so moving forward is moving towards index 0.
  const step = direction === 'forward' ? -1 : 1;
  return Math.min(Math.max(segment.index + step, segment.first), segment.last);
}

/** Commands for one drawing of the chart, for the floating toolbar and the object tree rows alike. */
export function useDrawingCommands(toolId: string, drawingId: string): DrawingCommands {
  const { chart } = useChartResources();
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
        const drawings = chart.current?.drawings;
        const current = shownSettingsOf(drawings, toolId, drawingId) ?? {};
        drawings?.setSettings(toolId, drawingId, { ...current, ...updates });
      },
      currentSettings: () => shownSettingsOf(chart.current?.drawings, toolId, drawingId),
      moveVisualOrder: (direction) => {
        const drawings = chart.current?.drawings;
        const layers = drawings?.layerList() ?? [];
        const segment = segmentOf(layers, toolId, drawingId);
        if (drawings !== undefined && segment !== undefined) {
          drawings.moveLayer(segment.index, visualOrderTarget(segment, direction));
        }
      },
      clone: () => {
        const drawings = chart.current?.drawings;
        const records = drawings?.exportRecords() ?? [];
        const source = records.find((record) => record.toolId === toolId && record.id === drawingId);
        if (drawings === undefined || source === undefined) {
          return;
        }
        const cloneId = newChartDrawingId();
        // The copy keeps the source's anchors, flags and side of the bars, so it stacks over it.
        drawings.replaceRecords([...records, { ...source, id: cloneId }]);
        // A replace stores silently, as an import does; a clone is the user's command, so it is saved.
        drawings.drawingsChanged();
        drawings.select(toolId, cloneId);
      },
    }),
    [chart, toolId, drawingId],
  );
}
