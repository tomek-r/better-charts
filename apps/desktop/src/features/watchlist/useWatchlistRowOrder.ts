import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { arrowStep, type ArrowSteps } from '../../shared/ui/keyboard/arrowStep';
import type { DropEdge, DropIndicator } from '../../shared/ui/reorder/rowDropTarget';
import { useRowDrag, type RowDragItemProps } from '../../shared/ui/reorder/useRowDrag';
import { entryKey, keyboardLanding, landingAt, visibleEntries } from './watchlistOrder';
import type { WatchlistEntry } from './watchlists';

/** The keys that remove the row the focus stands in. */
const REMOVE_KEYS: ReadonlySet<string> = new Set(['Delete', 'Backspace']);

/** The step each arrow key takes along the visible rows. */
const ARROW_STEPS: ArrowSteps = { ArrowDown: 1, ArrowUp: -1 };

/** What a row spreads on its `<li>`: the drag gestures and the row keys. */
export interface WatchlistRowItemProps extends RowDragItemProps {
  readonly onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => void;
}

/** The order one list's rows share: their drag props, their buttons and their removal. */
export interface WatchlistRowOrder {
  /** The `<li>` props of the row at `index` among the visible rows. */
  rowProps(entry: WatchlistEntry, index: number): WatchlistRowItemProps;
  /** Binds one row's name button under its key, so focus can return to it. */
  rowButtonRef(key: string): (button: HTMLButtonElement | null) => void;
  /** Gives the row keyed `key` the focus once the change that names it is rendered. */
  focusAfterChange(key: string): void;
  /** Removes a row and hands its focus on to the row that takes its place. */
  removeRow(entry: WatchlistEntry): void;
}

/** The arrow step `key` takes along the visible rows, or undefined for every other key. */
function arrowStepOf(key: string): 1 | -1 | undefined {
  const step = arrowStep(key, ARROW_STEPS);
  return step === 1 || step === -1 ? step : undefined;
}

/** The index of the visible row keyed `key`, or -1 when no visible row carries it. */
function rowIndexOf(rows: readonly WatchlistEntry[], key: string): number {
  return rows.findIndex((row) => entryKey(row) === key);
}

/**
 * The order of one list's visible rows: the drag that moves a row onto another, the buttons that take the
 * focus back after a move or a rename, and the keys that move, walk and remove a row. Alt+ArrowUp/Down moves
 * the focused row, plain arrows walk the focus over the visible rows, and Delete or Backspace removes the
 * focused row. While `canMove` is false, as it is under an active sort, no row drags and Alt+Arrow moves
 * nothing, though the key is still consumed.
 */
export function useWatchlistRowOrder(
  entries: readonly WatchlistEntry[],
  moveEntry: (movedKey: string, targetKey: string, edge: DropEdge) => void,
  removeEntry: (entry: WatchlistEntry) => void,
  addButtonRef: RefObject<HTMLButtonElement | null>,
  canMove = true,
): WatchlistRowOrder {
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  // The key of the row a change refocuses once the changed entries are rendered.
  const pendingFocusKey = useRef<string | undefined>(undefined);
  const rows = visibleEntries(entries);

  const focusAfterChange = (key: string) => {
    pendingFocusKey.current = key;
  };

  useLayoutEffect(() => {
    const key = pendingFocusKey.current;
    if (key === undefined) {
      return;
    }
    // The key is spent by this render whether or not its row is there, so a refused change never takes the
    // focus of a later one.
    pendingFocusKey.current = undefined;
    rowButtons.current.get(key)?.focus();
  }, [entries]);

  const rowButtonRef = (key: string) => (button: HTMLButtonElement | null) => {
    if (button === null) {
      rowButtons.current.delete(key);
      return;
    }
    rowButtons.current.set(key, button);
  };

  const moveRowByKeyboard = (entry: WatchlistEntry, step: 1 | -1) => {
    const movedKey = entryKey(entry);
    const landing = keyboardLanding(rows, rowIndexOf(rows, movedKey), step);
    const target = landing === undefined ? undefined : rows[landing.index];
    if (landing === undefined || target === undefined) {
      return;
    }
    focusAfterChange(movedKey);
    moveEntry(movedKey, entryKey(target), landing.edge);
  };

  const focusNeighbourRow = (entry: WatchlistEntry, step: 1 | -1) => {
    const index = rowIndexOf(rows, entryKey(entry));
    const neighbour = index < 0 ? undefined : rows[index + step];
    if (neighbour !== undefined) {
      rowButtons.current.get(entryKey(neighbour))?.focus();
    }
  };

  const removeRow = (entry: WatchlistEntry) => {
    const index = rowIndexOf(rows, entryKey(entry));
    const next = index < 0 ? undefined : (rows[index + 1] ?? rows[index - 1]);
    removeEntry(entry);
    if (next === undefined) {
      addButtonRef.current?.focus();
      return;
    }
    rowButtons.current.get(entryKey(next))?.focus();
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLLIElement>, entry: WatchlistEntry) => {
    const step = arrowStepOf(event.key);
    if (step !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      if (event.altKey) {
        if (canMove) {
          moveRowByKeyboard(entry, step);
        }
        return;
      }
      focusNeighbourRow(entry, step);
      return;
    }
    if (!REMOVE_KEYS.has(event.key)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    removeRow(entry);
  };

  const dropRow = (fromIndex: number, landing: DropIndicator) => {
    const moved = rows[fromIndex];
    const target = rows[landing.index];
    if (moved === undefined || target === undefined) {
      return;
    }
    moveEntry(entryKey(moved), entryKey(target), landing.edge);
  };
  const rowDrag = useRowDrag(dropRow, (fromIndex, hovered) => landingAt(rows, fromIndex, hovered));

  return {
    rowProps: (entry, index) => ({ ...rowDrag(index, canMove), onKeyDown: (event) => onRowKeyDown(event, entry) }),
    rowButtonRef,
    focusAfterChange,
    removeRow,
  };
}
