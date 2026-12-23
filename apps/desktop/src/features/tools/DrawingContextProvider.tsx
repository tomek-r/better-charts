import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { FavoriteToolsContext, createFavoriteDrawingToolsStore } from './favorites/favoriteDrawingTools';
import { MagnetContext, createMagnetStore } from './magnet/magnetSettings';
import { KeepDrawingContext, createKeepDrawingStore } from './keepDrawing/keepDrawingSettings';
import { LockContext, createLockStore } from './lock/lockSettings';
import { HideContext, createHideStore } from './hide/hideSettings';
import { RemoveObjectsContext, createRemoveObjectsStore } from './remove/removeSettings';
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
 * It also creates the stores the drawing tools share with the app: the starred tools, the requests for an
 * inline text editor, the magnet's settings, the stay-in-drawing switch, the chart lock's settings, the chart
 * hide's settings and the remove objects switch. Each is created by this provider's own lazy initializer, so
 * every mounted workspace starts from storage instead of from another workspace's state, and nothing here is a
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
  const [magnetStore] = useState(() => createMagnetStore());
  const [keepDrawingStore] = useState(() => createKeepDrawingStore());
  const [lockStore] = useState(() => createLockStore());
  const [hideStore] = useState(() => createHideStore());
  const [removeObjectsStore] = useState(() => createRemoveObjectsStore());

  return (
    <FavoriteToolsContext value={favoriteStore}>
      <MagnetContext value={magnetStore}>
        <KeepDrawingContext value={keepDrawingStore}>
          <LockContext value={lockStore}>
            <HideContext value={hideStore}>
              <RemoveObjectsContext value={removeObjectsStore}>
                <InlineTextEditContext value={inlineTextEditStore}>
                  <DrawingContext value={value}>{children}</DrawingContext>
                </InlineTextEditContext>
              </RemoveObjectsContext>
            </HideContext>
          </LockContext>
        </KeepDrawingContext>
      </MagnetContext>
    </FavoriteToolsContext>
  );
}

export function useChartDrawing(): DrawingState {
  return useRequiredContext(DrawingContext, 'useChartDrawing must be used inside DrawingContextProvider.');
}
