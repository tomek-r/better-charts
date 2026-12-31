import { useState } from 'react';
import { CommandButton } from '../../../shared/ui/button/CommandButton';
import { useAnyOpenChartHasSavedBars, useNoOpenChartDrawn } from '../../chart/useChartDrawn';
import { useChartDrawing } from '../DrawingContextProvider';
import { DrawingToolIcon } from '../rail/DrawingToolIcon';
import {
  framePanelStyle,
  useDrawingToolbarPosition,
  type DrawingToolbarPlacement,
} from '../drawingToolbar/useDrawingToolbarPosition';
import { GripIcon } from '../drawingToolbar/drawingToolbarIcons';
import { loadFavoriteBarPosition, saveFavoriteBarPosition, useFavoriteDrawingTools } from './favoriteDrawingTools';
import { findChartToolPlugin, type RegisteredChartToolPlugin } from '../registry';
import { useActivateChartTool } from '../rail/useActivateChartTool';

const BAR_ICON_SIZE_PX = 20;
/** The bar hangs below the drawing toolbar's own default place, so the two never open over each other. */
const DEFAULT_TOP_INSET_PX = 56;

const MOVE_BAR_LABEL = 'Move favorites bar';

/** The starred tools this app still knows and that place a drawing, in the order they were starred. */
function favoritedTools(favorites: readonly string[]): RegisteredChartToolPlugin[] {
  return favorites.flatMap((id) => {
    const plugin = findChartToolPlugin(id);
    return plugin !== undefined && plugin.placesDrawings ? [plugin] : [];
  });
}

/**
 * The favorites bar: the drawing tools the user starred, one button each, floating over the chart grid.
 * One bar serves the whole window: the grip on its left drags it across every open chart, and the place it
 * is left at is kept for the next run. It stands only while a chart is drawn or shows its saved bars and at
 * least one starred tool is registered, so it never shows an empty row of buttons; while no chart is drawn
 * it is inert.
 */
export function FavoriteDrawingToolsBar() {
  const noOpenChartDrawn = useNoOpenChartDrawn();
  const anyOpenChartHasSavedBars = useAnyOpenChartHasSavedBars();
  const { activeChartToolId } = useChartDrawing();
  const { favorites } = useFavoriteDrawingTools();
  const activateTool = useActivateChartTool();
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  // Where the bar was left is read once per mount: the drag writes back every place it reaches.
  const [placement] = useState<DrawingToolbarPlacement>(() => ({
    initial: loadFavoriteBarPosition(),
    store: saveFavoriteBarPosition,
  }));
  const { position, gripHandlers } = useDrawingToolbarPosition(panel, placement);
  const tools = favoritedTools(favorites);
  if ((noOpenChartDrawn && !anyOpenChartHasSavedBars) || tools.length === 0) {
    return null;
  }
  return (
    <div
      ref={setPanel}
      role="toolbar"
      aria-label="Favorite drawing tools"
      className="drawing-toolbar favorite-tools-bar"
      style={framePanelStyle(position, DEFAULT_TOP_INSET_PX)}
      inert={noOpenChartDrawn}
    >
      <CommandButton label={MOVE_BAR_LABEL} className="drawing-toolbar-button drawing-toolbar-grip" {...gripHandlers}>
        <GripIcon />
      </CommandButton>
      {tools.map(({ id, label }) => {
        const active = activeChartToolId === id;
        return (
          <CommandButton
            key={id}
            label={label}
            className={`drawing-toolbar-button favorite-tools-button${active ? ' active' : ''}`}
            pressed={active}
            onClick={() => activateTool(id)}
          >
            <DrawingToolIcon name={id} size={BAR_ICON_SIZE_PX} />
          </CommandButton>
        );
      })}
    </div>
  );
}
