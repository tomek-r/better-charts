import { createContext, useCallback, useMemo, useState, type ReactNode } from 'react';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartDrawings } from '../../chart/engine/drawings/chartDrawings';
import type { ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import {
  DEFAULT_TIMEFRAME_VISIBILITY,
  type DrawingTimeframeVisibility,
} from '../../chart/engine/drawings/timeframeVisibility';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { resolveSettingValues, type SettingsSchema } from '../../chart/engine/settings/settingsSchema';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import { useDrawingSelection } from '../drawingToolbar/useDrawingSelection';
import { findChartToolPlugin } from '../registry';
import { DrawingSettingsDialog, type DrawingSettingsDialogProps } from './DrawingSettingsDialog';

/** The drawing whose settings are open, with the values the dialog started from. */
interface OpenDrawingSettings {
  readonly toolId: string;
  readonly drawingId: string;
  readonly values: SettingValues;
  readonly points: readonly ChartDrawingPoint[];
  readonly timeframeVisibility: DrawingTimeframeVisibility;
  /** The bars the drawing is read against, captured as the dialog opens, as the rows are read once. */
  readonly timeModel?: TimeModel;
}

/** What the app shares about drawing settings: the one command that opens them. */
interface DrawingSettingsContextValue {
  readonly openDrawingSettings: (toolId: string, drawingId: string) => void;
}

const DrawingSettingsContext = createContext<DrawingSettingsContextValue | null>(null);

/** What a drawing stores that the dialog edits: settings with each default filling the gaps, anchors and timeframes. */
function storedDrawingState(
  drawings: ChartDrawings | undefined,
  toolId: string,
  drawingId: string,
  settings: SettingsSchema,
): Pick<OpenDrawingSettings, 'values' | 'points' | 'timeframeVisibility'> {
  const record = drawings?.exportRecords().find((entry) => entry.toolId === toolId && entry.id === drawingId);
  return {
    values: resolveSettingValues(settings, record?.settings),
    points: record?.points ?? [],
    timeframeVisibility: record?.timeframeVisibility ?? DEFAULT_TIMEFRAME_VISIBILITY,
  };
}

type ChartResourcesRef = ReturnType<typeof useChartResources>['chart'];

/** The drawings of the mounted chart, read at call time rather than during render. */
function drawingsOf(chart: ChartResourcesRef): ChartDrawings | undefined {
  return chart.current?.drawings;
}

/**
 * The bars the Coordinates tab reads: the live model, with the decimals of the pane the drawing sits on,
 * so a drawing in an indicator's own pane shows its value with that pane's decimals; the price pane's
 * drawings keep the model's own precision. The model is never spread: its members are live getters.
 */
function timeModelOf(chart: ChartResourcesRef, toolId: string, drawingId: string): TimeModel | undefined {
  const resources = chart.current;
  const model = resources?.timeModel;
  const digits = resources?.drawings.ownPaneDigits(toolId, drawingId);
  if (model === undefined || digits === undefined) {
    return model;
  }
  return {
    get bars() {
      return model.bars;
    },
    get timeframe() {
      return model.timeframe;
    },
    get intervalSeconds() {
      return model.intervalSeconds;
    },
    lastBar: () => model.lastBar(),
    pricePrecision: digits,
  };
}

/**
 * Opens the settings of one drawing, from the floating toolbar or from an object tree row alike. The
 * answers function keeps its identity while the chart does, so the rows that hold it do not re-render
 * when a dialog opens or closes.
 */
export function useOpenDrawingSettings(): (toolId: string, drawingId: string) => void {
  const { openDrawingSettings } = useRequiredContext(
    DrawingSettingsContext,
    'useOpenDrawingSettings must be used within DrawingSettingsProvider.',
  );
  return openDrawingSettings;
}

export interface DrawingSettingsProviderProps {
  readonly children: ReactNode;
}

/**
 * Holds the drawing whose settings are open, and renders that one dialog. It sits above the chart and
 * the object tree, so both open the same dialog instead of keeping a copy each.
 */
export function DrawingSettingsProvider({ children }: DrawingSettingsProviderProps) {
  const { chart } = useChartResources();
  const selection = useDrawingSelection();
  const [target, setTarget] = useState<OpenDrawingSettings | null>(null);

  const openDrawingSettings = useCallback(
    (toolId: string, drawingId: string) => {
      const drawings = drawingsOf(chart);
      const plugin = findChartToolPlugin(toolId);
      if (plugin === undefined) {
        return;
      }
      // Opening selects the drawing too, so the dialog clears itself when another drawing is picked.
      drawings?.select(toolId, drawingId);
      const stored = storedDrawingState(drawings, toolId, drawingId, plugin);
      setTarget({ toolId, drawingId, ...stored, timeModel: timeModelOf(chart, toolId, drawingId) });
    },
    [chart],
  );

  const contextValue = useMemo(() => ({ openDrawingSettings }), [openDrawingSettings]);

  // The dialog closes itself once its exit animation ends, which is when `closeSettings` clears the target.
  const saveSettings: DrawingSettingsDialogProps['onSave'] = (values, points, timeframeVisibility) => {
    const drawings = chart.current?.drawings;
    if (target !== null && drawings !== undefined) {
      // Anchors go first and only when edited: a refusal leaves the dialog open with nothing applied.
      if (points !== undefined && !drawings.setPoints(target.toolId, target.drawingId, points)) {
        return false;
      }
      drawings.setSettings(target.toolId, target.drawingId, values);
      if (timeframeVisibility !== undefined) {
        drawings.setTimeframeVisibility(target.toolId, target.drawingId, timeframeVisibility);
      }
    }
    return true;
  };

  /** Runs one preview operation on the open drawing's chart, doing nothing while no drawing is open. */
  const withOpenDrawing = (operate: (drawings: ChartDrawings, open: OpenDrawingSettings) => void): void => {
    const drawings = chart.current?.drawings;
    if (target !== null && drawings !== undefined) {
      operate(drawings, target);
    }
  };

  /** Shows values on the open drawing without saving them: what a resting draft does. */
  const previewSettings: DrawingSettingsDialogProps['onPreview'] = (values) => {
    withOpenDrawing((drawings, open) => drawings.previewSettings(open.toolId, open.drawingId, values));
  };

  /** Shows the edited anchors on the open drawing without saving them: what a resting Coordinates tab does. */
  const previewPoints: DrawingSettingsDialogProps['onPreviewPoints'] = (points) => {
    withOpenDrawing((drawings, open) => drawings.previewPoints(open.toolId, open.drawingId, points));
  };

  // Closing without OK puts the stored settings back, undoing any preview; repeating it changes nothing.
  const revertPreview: DrawingSettingsDialogProps['onRevert'] = () => {
    withOpenDrawing((drawings, open) => {
      drawings.endSettingsPreview(open.toolId, open.drawingId);
      drawings.endPointsPreview(open.toolId, open.drawingId);
    });
  };

  const closeSettings = () => {
    setTarget(null);
  };

  const plugin = target === null ? undefined : findChartToolPlugin(target.toolId);
  return (
    <DrawingSettingsContext value={contextValue}>
      {children}
      {target !== null && plugin !== undefined && target.drawingId === selection?.drawingId ? (
        <DrawingSettingsDialog
          label={plugin.label}
          settings={plugin}
          initialValues={target.values}
          initialPoints={target.points}
          initialTimeframeVisibility={target.timeframeVisibility}
          timeModel={target.timeModel}
          onPreview={previewSettings}
          onPreviewPoints={previewPoints}
          onRevert={revertPreview}
          onSave={saveSettings}
          onClose={closeSettings}
        />
      ) : null}
    </DrawingSettingsContext>
  );
}
