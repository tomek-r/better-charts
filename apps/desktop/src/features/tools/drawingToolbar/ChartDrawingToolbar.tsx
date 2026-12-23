import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useStore } from 'zustand';
import type { ChartLayerEntry } from '../../chart/engine/drawings/chartDrawings';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../../chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../chart/engine/settings/settingsSchema';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { useLayerList } from '../../object-tree/useLayerList';
import { useOpenDrawingSettings } from '../drawingSettings/DrawingSettingsProvider';
import { findChartToolPlugin, type RegisteredChartToolPlugin } from '../registry';
import { useDrawingCommands } from '../useDrawingCommands';
import { DrawingToolbar, type DrawingToolbarProps } from './DrawingToolbar';
import { commandTextKey, useInlineTextEditStore } from './inlineTextEditStore';
import { InlineDrawingTextEditor } from './InlineDrawingTextEditor';
import { useDrawingToolbarPosition } from './useDrawingToolbarPosition';
import { useDrawingSelection } from './useDrawingSelection';

/** Hands the keyboard back to the chart once the toolbar the command was pressed on is gone. */
function focusChartHost(chartHost: RefObject<HTMLDivElement | null>): void {
  chartHost.current?.focus();
}

/** The stored record of one drawing, read from the chart's cached layer list. */
function storedRecordOf(
  layers: readonly ChartLayerEntry[],
  toolId: string,
  drawingId: string,
): ChartDrawingRecord | undefined {
  for (const entry of layers) {
    if (entry.kind === 'drawing' && entry.record.toolId === toolId && entry.record.id === drawingId) {
      return entry.record;
    }
  }
  return undefined;
}

interface SelectedDrawingToolbarProps extends Pick<
  DrawingToolbarProps,
  'position' | 'gripHandlers' | 'panelRef' | 'record'
> {
  readonly plugin: RegisteredChartToolPlugin;
  readonly selection: ChartDrawingSelection;
  /** The settings the drawing is shown with, resolved against the tool's schema. */
  readonly settings: SettingValues;
}

/** The toolbar of one selected drawing, whose commands run through that drawing's ids. */
function SelectedDrawingToolbar({
  plugin,
  selection,
  settings,
  position,
  gripHandlers,
  panelRef,
  record,
}: SelectedDrawingToolbarProps) {
  const { chartHost } = useChartResources();
  const openDrawingSettings = useOpenDrawingSettings();
  const commands = useDrawingCommands(selection.toolId, selection.drawingId);
  const textEditStore = useInlineTextEditStore();
  const lastEdit = useStore(textEditStore, (state) => state.lastEdit);
  const openSettings = () => openDrawingSettings(selection.toolId, selection.drawingId);
  const toggleLock = () => {
    commands.setLocked(!selection.locked);
  };
  const removeDrawing = () => {
    commands.remove();
    focusChartHost(chartHost);
  };
  const toggleVisibility = () => {
    commands.setVisible(!selection.visible);
    if (selection.visible) {
      // Hiding clears the selection with it, so the toolbar goes and the chart keeps the keyboard.
      focusChartHost(chartHost);
    }
  };

  return (
    <DrawingToolbar
      plugin={plugin}
      settings={settings}
      position={position}
      locked={selection.locked}
      visible={selection.visible}
      gripHandlers={gripHandlers}
      panelRef={panelRef}
      record={record}
      onOpenSettings={openSettings}
      onToggleLock={toggleLock}
      onToggleVisibility={toggleVisibility}
      onRemove={removeDrawing}
      onSettingsChange={commands.setSettings}
      onReplaceRecord={commands.replaceRecord}
      lastEditTextKey={commandTextKey(lastEdit, selection)}
      onMoveVisualOrder={commands.moveVisualOrder}
      onClone={commands.clone}
    />
  );
}

/**
 * The toolbar of the selected drawing: the one place the app commands a drawing. It renders nothing
 * while nothing is selected, which is how the pointer tools get no toolbar. The settings dialog its
 * settings button opens lives in DrawingSettingsProvider, which the object tree opens too. The place
 * the user dragged it to is held here, so it survives the toolbar going away between selections. The
 * inline text editor of a drawing that asks for one is mounted beside it, over the same frame.
 */
export function ChartDrawingToolbar() {
  const selection = useDrawingSelection();
  const layers = useLayerList();
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const { position, gripHandlers } = useDrawingToolbarPosition(panel);
  const textEditStore = useInlineTextEditStore();
  const plugin = selection === null ? undefined : findChartToolPlugin(selection.toolId);
  const record = selection === null ? undefined : storedRecordOf(layers, selection.toolId, selection.drawingId);
  const settings = useMemo(
    () => (plugin === undefined ? undefined : resolveSettingValues(plugin, record?.settings)),
    [plugin, record],
  );

  useEffect(() => {
    textEditStore.getState().dropDeselectedLastEdit(selection);
  }, [selection, textEditStore]);

  return (
    <>
      {selection === null || plugin === undefined || settings === undefined ? null : (
        <SelectedDrawingToolbar
          plugin={plugin}
          selection={selection}
          settings={settings}
          position={position}
          gripHandlers={gripHandlers}
          panelRef={setPanel}
          record={record}
        />
      )}
      <InlineDrawingTextEditor />
    </>
  );
}
