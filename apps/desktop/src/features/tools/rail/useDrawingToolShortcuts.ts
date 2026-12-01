import { useEffect } from 'react';
import { offersTextEditing } from '../../../shared/ui/textEditing/textEditingTarget';
import { CHART_TOOL_PLUGINS } from '../registry';
import { useActivateChartTool } from './useActivateChartTool';

/** Alt alone, with no other modifier held: Option on macOS, Alt everywhere else. */
function isAltOnly(event: KeyboardEvent): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

/**
 * The drawing tools' own shortcuts: the plugin that declares an Alt binding for the pressed key
 * (`plugin.shortcut`) becomes the active tool, the same way picking it from the rail does. Nothing is
 * claimed while a field is being typed in, so the chart's keys never eat a letter meant for an input.
 */
export function useDrawingToolShortcuts(): void {
  const activateTool = useActivateChartTool();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isAltOnly(event) || offersTextEditing(event.target)) {
        return;
      }
      const plugin = CHART_TOOL_PLUGINS.find((candidate) => candidate.shortcut?.code === event.code);
      if (plugin === undefined) {
        return;
      }
      event.preventDefault();
      activateTool(plugin.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activateTool]);
}
