import { useState, type DragEvent } from 'react';
import { dropEdgeAt, type DropEdge, type DropIndicator } from './rowDropTarget';

/** What a reorderable row spreads on its `<li>`: the HTML5 drag events, and the attributes row-drag.css selects. */
export interface RowDragItemProps {
  /** False while the row stays put: a row that stays put starts no drag. */
  readonly draggable: boolean;
  readonly 'data-row-index': number;
  /** 'true' while this row is the dragged one, which dims it. */
  readonly 'data-dragging': 'true' | undefined;
  /** The side of this row a drop would land on: undefined for every row the pointer is not over. */
  readonly 'data-drop-edge': DropEdge | undefined;
  readonly onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  readonly onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  readonly onDragLeave: () => void;
  readonly onDrop: (event: DragEvent<HTMLLIElement>) => void;
  readonly onDragEnd: () => void;
}

/** The place a dragged row lands on, from the row it started as and the place the pointer names. */
type LandingAt = (fromIndex: number, hovered: DropIndicator) => DropIndicator;

/** A list whose rows land on the hovered edge: the drop line and the drop share one place. */
const HOVERED_PLACE: LandingAt = (_fromIndex, hovered) => hovered;

/** The place the pointer names on the row it is over: that row, and the edge the pointer's height falls on. */
function hoveredPlace(rowIndex: number, event: DragEvent<HTMLLIElement>): DropIndicator {
  return { index: rowIndex, edge: dropEdgeAt(event) };
}

/**
 * The drag half of a reorderable list: a row drags with HTML5 drag and drop, and every drop is handed to
 * `dropRow` with the row it came from and the place it lands on. `landingAt` names the place the row really
 * lands on for the hovered one — a list that folds rows together draws its drop line there too — and a row
 * that stays put starts no drag.
 */
export function useRowDrag(
  dropRow: (fromIndex: number, landing: DropIndicator) => void,
  landingAt: LandingAt = HOVERED_PLACE,
): (rowIndex: number, draggable?: boolean) => RowDragItemProps {
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const endDrag = () => {
    setDraggingIndex(null);
    setDropIndicator(null);
  };

  const onDragOver = (rowIndex: number, event: DragEvent<HTMLLIElement>) => {
    if (draggingIndex === null) {
      return;
    }
    // preventDefault is what makes this row a drop target.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const landing = landingAt(draggingIndex, hoveredPlace(rowIndex, event));
    setDropIndicator((current) =>
      current?.index === landing.index && current.edge === landing.edge ? current : landing,
    );
  };

  const onDrop = (rowIndex: number, event: DragEvent<HTMLLIElement>) => {
    event.preventDefault();
    const source = draggingIndex;
    endDrag();
    if (source === null) {
      return;
    }
    dropRow(source, landingAt(source, hoveredPlace(rowIndex, event)));
  };

  return (rowIndex: number, draggable = true): RowDragItemProps => ({
    draggable,
    'data-row-index': rowIndex,
    'data-dragging': draggingIndex === rowIndex ? 'true' : undefined,
    'data-drop-edge': dropIndicator?.index === rowIndex ? dropIndicator.edge : undefined,
    onDragStart: (event) => {
      if (!draggable) {
        return;
      }
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(rowIndex));
      setDraggingIndex(rowIndex);
    },
    onDragOver: (event) => onDragOver(rowIndex, event),
    onDragLeave: () => setDropIndicator(null),
    onDrop: (event) => onDrop(rowIndex, event),
    onDragEnd: endDrag,
  });
}
