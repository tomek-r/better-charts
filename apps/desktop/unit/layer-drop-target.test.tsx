// @vitest-environment jsdom
import type { DragEvent } from 'react';
import { expect, test } from 'vitest';
import { type DropEdge, dropEdgeAt, dropTargetIndex } from '../src/features/object-tree/layerDropTarget';

/** The box a row reports to a drag: jsdom lays nothing out, so each case states the geometry it sees. */
function rowRect(top: number, height: number): DOMRect {
  const box = { x: 0, y: top, width: 0, height, top, right: 0, bottom: top + height, left: 0 };
  return { ...box, toJSON: () => box };
}

/** The drag a row's handler receives: the row the pointer is over, and where the pointer sits. */
function dragEventOn(row: HTMLLIElement, clientY: number): DragEvent<HTMLLIElement> {
  return { currentTarget: row, clientY } as unknown as DragEvent<HTMLLIElement>;
}

/** One pointer height against one row's box, and the edge the drop takes for it. */
interface EdgeCase {
  readonly name: string;
  readonly rowTop: number;
  readonly rowHeight: number;
  readonly clientY: number;
  readonly edge: DropEdge;
}

/**
 * Both sides of the row's middle, the middle itself, a pointer below the row's bottom and a row
 * nobody has measured yet, so every comparison of the edge is spent on a stated answer.
 */
const EDGE_CASES: readonly EdgeCase[] = [
  { name: 'far above the middle', rowTop: 100, rowHeight: 40, clientY: 110, edge: 'before' },
  { name: 'one pixel above the middle', rowTop: 100, rowHeight: 40, clientY: 119, edge: 'before' },
  { name: 'exactly on the middle', rowTop: 100, rowHeight: 40, clientY: 120, edge: 'after' },
  { name: 'one pixel below the middle', rowTop: 100, rowHeight: 40, clientY: 121, edge: 'after' },
  { name: 'below the bottom of the row', rowTop: 100, rowHeight: 40, clientY: 150, edge: 'after' },
  { name: 'on the top of a row with no height', rowTop: 100, rowHeight: 0, clientY: 100, edge: 'after' },
  { name: 'one pixel above a row with no height', rowTop: 100, rowHeight: 0, clientY: 99, edge: 'before' },
];

for (const pointer of EDGE_CASES) {
  test(`a pointer ${pointer.name} drops ${pointer.edge} the row`, () => {
    const row = document.createElement('li');
    row.getBoundingClientRect = () => rowRect(pointer.rowTop, pointer.rowHeight);

    expect(dropEdgeAt(dragEventOn(row, pointer.clientY))).toBe(pointer.edge);
  });
}

/** One dragged row leaving its place for a drop target, and the index the list lands it on. */
interface MoveCase {
  readonly name: string;
  readonly source: number;
  readonly target: number;
  readonly edge: DropEdge;
  readonly landsAt: number;
}

/** Every move a three-row list offers: up, down and onto the row's own place, from either edge. */
const MOVE_CASES: readonly MoveCase[] = [
  { name: 'the last row above the first', source: 2, target: 0, edge: 'before', landsAt: 0 },
  { name: 'the last row below the first', source: 2, target: 0, edge: 'after', landsAt: 1 },
  { name: 'a row above itself', source: 2, target: 2, edge: 'before', landsAt: 2 },
  { name: 'a row below itself', source: 2, target: 2, edge: 'after', landsAt: 2 },
  { name: 'the first row above the last', source: 0, target: 2, edge: 'before', landsAt: 1 },
  { name: 'the first row below the last', source: 0, target: 2, edge: 'after', landsAt: 2 },
  { name: 'the first row above itself', source: 0, target: 0, edge: 'before', landsAt: 0 },
  { name: 'the first row below itself', source: 0, target: 0, edge: 'after', landsAt: 0 },
];

for (const move of MOVE_CASES) {
  test(`moving ${move.name} lands it at index ${move.landsAt}`, () => {
    expect(dropTargetIndex(move.source, move.target, move.edge)).toBe(move.landsAt);
  });
}
