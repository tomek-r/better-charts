import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { arrowStep, type ArrowSteps } from '../../shared/ui/keyboard/arrowStep';
import { dropTargetIndex, type DropIndicator } from '../../shared/ui/reorder/rowDropTarget';
import { useRowDrag, type RowDragItemProps } from '../../shared/ui/reorder/useRowDrag';
import { focusRowNameAt, walkRowFocus } from './objectTreeRowFocus';

/** Everything one row needs to take part in the reordering. */
export interface RowReorder {
  readonly listItemProps: RowDragItemProps;
  /**
   * The row's name-button keys: Alt+Arrow moves the row, a plain arrow walks focus to the next one. A row
   * that stays put moves for no key, and a plain arrow still walks focus off it.
   */
  readonly onNameKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

export interface RowReorderList {
  readonly forRow: (rowIndex: number) => RowReorder;
  /** The list the moved row's focus is handed back through. */
  readonly listRef: RefObject<HTMLUListElement | null>;
}

/** Alt+Arrow moves the row one place: up the tree is toward the top of the list. */
const MOVE_STEPS: ArrowSteps = { ArrowUp: -1, ArrowDown: 1 };

/** The rows of a list whose content holds no lock: every row of it moves. */
const NO_LOCKED_ROWS: ReadonlySet<number> = new Set<number>();

/**
 * Reordering of a topmost-first row list: a row drags with HTML5 drag and drop, or moves with Alt+Arrow while
 * it holds focus. Both hand the move to `moveRow`, which owns what it does — a drawing moves through the
 * chart, an indicator through the saved settings — and a keyboard move keeps focus on the moved row. The
 * price pane's rows cross kinds, so one list holds the drawings, the price bars and its indicators together.
 *
 * `lockedRows` names the rows that stay put because their content holds a lock: such a row starts no drag and
 * moves for no Alt+Arrow, while a plain arrow still walks focus off it, and every other row — the drawing
 * rows and the bars row among them — keeps moving as it did.
 */
export function useLayerReorder(
  rowCount: number,
  moveRow: (fromIndex: number, toIndex: number) => void,
  lockedRows: ReadonlySet<number> = NO_LOCKED_ROWS,
): RowReorderList {
  const listRef = useRef<HTMLUListElement>(null);
  const [focusAfterMove, setFocusAfterMove] = useState<number | null>(null);

  // The moved row is another element after the re-render, so its focus is handed back here.
  useLayoutEffect(() => {
    if (focusAfterMove === null || listRef.current === null) {
      return;
    }
    focusRowNameAt(listRef.current, focusAfterMove);
    setFocusAfterMove(null);
  }, [focusAfterMove]);

  const dropRow = (fromIndex: number, landing: DropIndicator) => {
    // A drop on the row's own place moves nothing.
    const targetIndex = dropTargetIndex(fromIndex, landing.index, landing.edge);
    if (targetIndex !== fromIndex) {
      moveRow(fromIndex, targetIndex);
    }
  };

  const rowDragProps = useRowDrag(dropRow);

  const moveRowByKey = (rowIndex: number, step: number) => {
    const targetIndex = rowIndex + step;
    if (targetIndex < 0 || targetIndex >= rowCount) {
      return;
    }
    moveRow(rowIndex, targetIndex);
    setFocusAfterMove(targetIndex);
  };

  const forRow = (rowIndex: number): RowReorder => {
    const staysPut = lockedRows.has(rowIndex);
    return {
      listItemProps: rowDragProps(rowIndex, !staysPut),
      onNameKeyDown: (event) => {
        const step = arrowStep(event.key, MOVE_STEPS);
        if (event.altKey && step !== undefined) {
          event.preventDefault();
          if (!staysPut) {
            moveRowByKey(rowIndex, step);
          }
          return;
        }
        walkRowFocus(event);
      },
    };
  };

  return { forRow, listRef };
}
