import type { TabBox } from './tabOrder';

/** Where the bar's tabs sit, with the origin that reads a pointer x in the pixels they are measured in. */
export interface TabBarGeometry {
  readonly boxes: readonly TabBox[];
  /** The pointer x `clientX` names, in the pixels `boxes` are measured in. */
  contentX(clientX: number): number;
}

/** No bar to measure: nothing to land on, and a pointer x that means nothing. */
const NO_GEOMETRY: TabBarGeometry = { boxes: [], contentX: (clientX) => clientX };

/** Each tab's box: the wrapper spanning the tab and the close button beside it, which is what a drag carries. */
const TAB_BOX_SELECTOR = '.chart-tab';

/** Where the list's scrolled pixels start on screen: its left edge, walked back by how far it has scrolled. */
function scrolledOriginX(list: HTMLElement): number {
  return list.getBoundingClientRect().left - list.scrollLeft;
}

/** Reads where every tab of `list` sits, in the pixels `list` scrolls through. */
export function readTabGeometry(list: HTMLElement | null): TabBarGeometry {
  if (list === null) {
    return NO_GEOMETRY;
  }
  const originX = scrolledOriginX(list);
  const boxes = Array.from(list.querySelectorAll<HTMLElement>(TAB_BOX_SELECTOR), (tab) => {
    const box = tab.getBoundingClientRect();
    return { left: box.left - originX, width: box.width };
  });
  // The list keeps scrolling while a drag runs, so where its pixels start is read again for every pointer x.
  return { boxes, contentX: (clientX) => clientX - scrolledOriginX(list) };
}
