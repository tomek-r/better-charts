import { createContext } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import type { ChartDrawingTextEditRequest } from '../../chart/engine/tools/toolContract';

/**
 * The seam between a drawing and the app's text editor: a selected drawing paints a `+ Add text` cue, and a
 * press on that cue asks the app to open an inline editor there. The request travels through a store the chart
 * workspace creates and injects, so a tool still reaches the React tree without knowing what an editor is, and
 * a chart with no store subscriber simply drops the request.
 */

/** What the inline text edit store holds: the open request, and the two commands that move it. */
export interface InlineTextEditState {
  /** The edit the app was asked to open, or null while no editor is open. */
  readonly request: ChartDrawingTextEditRequest | null;
  /** Asks the app to edit one drawing's text in place, at the pane point the cue sits on. */
  open: (request: ChartDrawingTextEditRequest) => void;
  /** Drops the open request, which the editor asks when it saves and when it loses the focus. */
  close: () => void;
}

export type InlineTextEditStore = StoreApi<InlineTextEditState>;

/** One workspace's editor requests, empty until a drawing's cue asks for one. */
export function createInlineTextEditStore(): InlineTextEditStore {
  return createStore<InlineTextEditState>()((set) => ({
    request: null,
    open: (request) => {
      set({ request });
    },
    close: () => {
      set({ request: null });
    },
  }));
}

/** The editor requests of the mounted workspace; the provider creates the store and injects it here. */
export const InlineTextEditContext = createContext<InlineTextEditStore | null>(null);

export function useInlineTextEditStore(): InlineTextEditStore {
  return useRequiredContext(
    InlineTextEditContext,
    'useInlineTextEditStore must be used inside DrawingContextProvider.',
  );
}
