import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { FavoriteToolsContext, createFavoriteDrawingToolsStore } from './favorites/favoriteDrawingTools';
import type { ChartToolId } from './registry';
import { InlineTextEditContext, createInlineTextEditStore } from './drawingToolbar/inlineTextEditStore';

export interface DrawingState {
  activeChartToolId: ChartToolId;
  selectChartTool: (tool: ChartToolId) => void;
}

const DrawingContext = createContext<DrawingState | null>(null);

/**
 * Drawing toolbar state and setter, isolated from the chart's other state.
 *
 * The chart workspace owns the state and injects it here, so the toolbar and
 * its consumers re-render only when the active tool changes — not on every
 * chart tick that updates the workspace.
 *
 * It also creates the two stores the drawing tools share with the app: the
 * starred tools and the requests for an inline text editor. Both are created by
 * this provider's own lazy initializer, so each mounted workspace starts from
 * storage instead of from another workspace's state, and nothing here is a
 * module global.
 */
export function DrawingContextProvider({
  activeChartToolId,
  selectChartTool,
  children,
}: DrawingState & { children: ReactNode }) {
  const value = useMemo<DrawingState>(
    () => ({ activeChartToolId, selectChartTool }),
    [activeChartToolId, selectChartTool],
  );
  const [favoriteStore] = useState(() => createFavoriteDrawingToolsStore());
  const [inlineTextEditStore] = useState(() => createInlineTextEditStore());

  return (
    <FavoriteToolsContext value={favoriteStore}>
      <InlineTextEditContext value={inlineTextEditStore}>
        <DrawingContext value={value}>{children}</DrawingContext>
      </InlineTextEditContext>
    </FavoriteToolsContext>
  );
}

export function useChartDrawing(): DrawingState {
  return useRequiredContext(DrawingContext, 'useChartDrawing must be used inside DrawingContextProvider.');
}
