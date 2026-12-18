import { useAppPlatform } from '../../settings/AppSettingsProvider';
import { RedoIcon, UndoIcon } from '../../../shared/ui/icons/sharedIcons';
import { commandShortcutLabel } from '../../../shared/ui/keyboard/shortcutKeys';
import { useChartHistoryCommands, useChartHistorySteps } from './ChartHistoryProvider';
import { useChartHistoryShortcuts } from './useChartHistoryShortcuts';

/** The redo shortcut as the platform writes it: Shift-Command-Z on macOS, Ctrl+Y elsewhere. */
function redoShortcutLabel(macos: boolean): string {
  return macos ? '⇧' + commandShortcutLabel('Z', macos) : commandShortcutLabel('Y', macos);
}

/** The chart header's undo and redo buttons, which follow the history's steps and the keyboard shortcuts. */
export function ChartHistoryButtons() {
  const { canUndo, canRedo } = useChartHistorySteps();
  const { undo, redo } = useChartHistoryCommands();
  const macos = useAppPlatform() === 'macos';
  useChartHistoryShortcuts(macos);

  return (
    <>
      <button
        type="button"
        className="chart-header-button chart-header-icon-button"
        aria-label="Undo"
        title={`Undo (${commandShortcutLabel('Z', macos)})`}
        disabled={!canUndo}
        onClick={() => undo()}
      >
        <UndoIcon className="chart-header-icon" />
      </button>
      <button
        type="button"
        className="chart-header-button chart-header-icon-button"
        aria-label="Redo"
        title={`Redo (${redoShortcutLabel(macos)})`}
        disabled={!canRedo}
        onClick={() => redo()}
      >
        <RedoIcon className="chart-header-icon" />
      </button>
    </>
  );
}
