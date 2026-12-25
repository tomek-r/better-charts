/** Where one tab sits along the bar: its left edge and its width, both in the bar's own scrolled pixels. */
export interface TabBox {
  readonly left: number;
  readonly width: number;
}

/** The tab ids with `tabId` moved to `index`, every other tab keeping its order; the ids as they are otherwise. */
export function moveTabId(tabIds: readonly string[], tabId: string, index: number): readonly string[] {
  const from = tabIds.indexOf(tabId);
  if (from < 0) {
    return tabIds;
  }
  const others = tabIds.filter((id) => id !== tabId);
  const target = Math.min(Math.max(index, 0), others.length);
  if (target === from) {
    return tabIds;
  }
  return [...others.slice(0, target), tabId, ...others.slice(target)];
}

/**
 * The index among the other tabs that a drop into the gap `gapIndex` of the bar lands on, while the dragged
 * tab stands at `slot`: a gap past the dragged tab's own box counts that box, which the other tabs do not.
 */
export function landingIndexAt(gapIndex: number, slot: number): number {
  return gapIndex > slot ? gapIndex - 1 : gapIndex;
}

/** The index a pointer at `pointerX` lands on: how many tabs end before it, each counted by the middle of its box. */
export function dropIndexAt(pointerX: number, boxes: readonly TabBox[]): number {
  let index = 0;
  for (const box of boxes) {
    if (pointerX > box.left + box.width / 2) {
      index += 1;
    }
  }
  return index;
}

/** Where the landing mark stands: the left edge of the box at `index`, or past the last box when it lands last. */
export function dropMarkAt(index: number, boxes: readonly TabBox[]): number {
  const landed = boxes[index];
  if (landed !== undefined) {
    return landed.left;
  }
  const last = boxes.at(-1);
  return last === undefined ? 0 : last.left + last.width;
}
