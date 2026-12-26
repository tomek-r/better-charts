import type { ChartDrawingCommands } from '../../src/features/chart/engine/drawings/chartDrawings';

/**
 * The drawing commands of a chart whose drawings a test reads or changes. Every command a case does not drive is a
 * no-op, so a case overrides only the commands it reads, and the rest stay silent.
 */
export function chartDrawingCommandsOf(changes: Partial<ChartDrawingCommands> = {}): ChartDrawingCommands {
  return {
    selectedDrawing: () => null,
    selectDrawing: () => undefined,
    clearSelection: () => undefined,
    deleteDrawing: () => false,
    deleteDrawings: () => false,
    dropDrawingIfEmpty: () => false,
    deleteDrawingsOn: () => false,
    ownPaneDigits: () => undefined,
    setDrawingLocked: () => undefined,
    setAllLocked: () => undefined,
    setAllHidden: () => undefined,
    setDrawingVisible: () => undefined,
    setDrawingSettings: () => undefined,
    editNextText: () => undefined,
    previewDrawingSettings: () => undefined,
    endDrawingSettingsPreview: () => undefined,
    setDrawingTimeframeVisibility: () => undefined,
    setDrawingPoints: () => false,
    exportDrawings: () => [],
    shownDrawingSettings: () => [],
    replaceDrawings: () => undefined,
    drawingStack: () => [],
    setDrawingZOrders: () => undefined,
    ...changes,
  };
}

/**
 * Only the drawing commands a case names. Any other command is missing, so code that calls one throws and fails the
 * test instead of passing silently.
 */
export function onlyDrawingCommands(commands: Partial<ChartDrawingCommands>): ChartDrawingCommands {
  return commands as ChartDrawingCommands;
}
