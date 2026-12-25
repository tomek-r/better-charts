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
 * The drawing tool settings the whole app shares: the starred tools, the magnet's settings, the
 * stay-in-drawing switch, the chart lock's settings, the chart hide's settings and the remove objects switch.
 *
 * They belong to the app rather than to a chart, so this provider sits above the chart workspaces and every
 * chart's pane, header and ticket read the one set. Each store is created by this provider's own lazy
 * initializer, so the app starts from storage and nothing here is a module global.
 */
export function DrawingToolSettingsProvider({ children }: { children: ReactNode }) {
  const [favoriteStore] = useState(() => createFavoriteDrawingToolsStore());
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
              <RemoveObjectsContext value={removeObjectsStore}>{children}</RemoveObjectsContext>
            </HideContext>
          </LockContext>
        </KeepDrawingContext>
      </MagnetContext>
    </FavoriteToolsContext>
  );
}

/**
 * Drawing toolbar state and the chart's inline text editor store, isolated from the chart's other state.
 *
 * The chart workspace owns both and injects them here, so the toolbar and its
 * consumers re-render only when the active tool changes — not on every
 * chart tick that updates the workspace. The inline text editor store comes from
 * the workspace, so every scope showing one chart edits the same text; the
 * settings the drawing tools share with the whole app come from DrawingToolSettingsProvider.
 */
export function DrawingContextProvider({
  activeChartToolId,
  selectChartTool,
  inlineTextEditStore,
  children,
}: DrawingState & { inlineTextEditStore: ReturnType<typeof createInlineTextEditStore>; children: ReactNode }) {
  const value = useMemo<DrawingState>(
    () => ({ activeChartToolId, selectChartTool }),
    [activeChartToolId, selectChartTool],
  );

  return (
    <InlineTextEditContext value={inlineTextEditStore}>
      <DrawingContext value={value}>{children}</DrawingContext>
    </InlineTextEditContext>
  );
}

export function useChartDrawing(): DrawingState {
  return useRequiredContext(DrawingContext, 'useChartDrawing must be used inside DrawingContextProvider.');
}
