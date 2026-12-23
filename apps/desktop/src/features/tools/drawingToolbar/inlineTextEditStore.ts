import { createContext } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import type { ChartDrawingSelection } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingTextEditRequest } from '../../chart/engine/tools/toolContract';

/**
 * The seam between a drawing and the app's text editor: a selected drawing paints a `+ Add text` cue, and a
 * press on that cue asks the app to open an inline editor there. The request travels through a store the chart
 * workspace creates and injects, so a tool still reaches the React tree without knowing what an editor is, and
 * a chart with no store subscriber simply drops the request.
 */

/**
 * The text one inline edit worked on, named by the drawing it belongs to and the key of its text. A tool's own
 * commands act from it, as a table adds a column beside the cell of the text that was edited last.
 */
export interface DrawingTextEdit {
  readonly toolId: string;
  readonly drawingId: string;
  readonly textKey: string;
}

/** Whether a text edit worked on the drawing that is selected now. */
function isEditOfSelection(edit: DrawingTextEdit, selection: ChartDrawingSelection): boolean {
  return edit.toolId === selection.toolId && edit.drawingId === selection.drawingId;
}

/**
 * The text key a tool's own commands act from: the text of the last edit, while its drawing is still the
 * selection, and null while no edit is known or its drawing has been left behind.
 */
export function commandTextKey(
  lastEdit: DrawingTextEdit | null,
  selection: ChartDrawingSelection | null,
): string | null {
  if (lastEdit === null || selection === null || !isEditOfSelection(lastEdit, selection)) {
    return null;
  }
  return lastEdit.textKey;
}

/** The text an opened edit works on, or null while the request names no text key. */
function textEditOf(request: ChartDrawingTextEditRequest): DrawingTextEdit | null {
  if (request.textKey === undefined) {
    return null;
  }
  return { toolId: request.toolId, drawingId: request.drawingId, textKey: request.textKey };
}

/** What the inline text edit store holds: the open request, the text edited last, and the commands that move them. */
export interface InlineTextEditState {
  /** The edit the app was asked to open, or null while no editor is open. */
  readonly request: ChartDrawingTextEditRequest | null;
  /**
   * The edit that last named a text. It outlives the editor closing, so a command chosen from the toolbar
   * still names the text it acts from, and it goes once its drawing is no longer the selection.
   */
  readonly lastEdit: DrawingTextEdit | null;
  /** Asks the app to edit one drawing's text in place, at the pane point the cue sits on. */
  open: (request: ChartDrawingTextEditRequest) => void;
  /** Drops the open request, which the editor asks when it saves and when it loses the focus. */
  close: () => void;
  /** Drops the last edit once its drawing is no longer the selection, so no command acts on a drawing left behind. */
  dropDeselectedLastEdit: (selection: ChartDrawingSelection | null) => void;
}

export type InlineTextEditStore = StoreApi<InlineTextEditState>;

/** One workspace's editor requests, empty until a drawing's cue asks for one. */
export function createInlineTextEditStore(): InlineTextEditStore {
  return createStore<InlineTextEditState>()((set, get) => ({
    request: null,
    lastEdit: null,
    open: (request) => {
      set({ request, lastEdit: textEditOf(request) });
    },
    close: () => {
      set({ request: null });
    },
    dropDeselectedLastEdit: (selection) => {
      const { lastEdit } = get();
      if (lastEdit === null || (selection !== null && isEditOfSelection(lastEdit, selection))) {
        return;
      }
      set({ lastEdit: null });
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
