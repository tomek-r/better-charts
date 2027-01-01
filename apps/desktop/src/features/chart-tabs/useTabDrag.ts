import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { capturePointerDrag } from '../../shared/ui/pointerDrag/capturePointerDrag';
import type { TabBarGeometry } from './tabBarGeometry';
import { dropIndexAt, dropMarkAt } from './tabOrder';

/** How far the pointer travels before a press on a tab turns into a drag, keeping a shaky click a click. */
const DRAG_START_DISTANCE = 4;

/** The primary button: only it picks a tab up, so a right press keeps whatever it opens. */
const PRIMARY_BUTTON = 0;

/** The tab a drag carries, with the place it would land at in the bar's own scrolled pixels. */
export interface DraggedTab {
  readonly tabId: string;
  readonly markAt: number;
}

/** Dragging one tab along the bar: the tab in the air, the mark it shows and the press that starts it. */
export interface TabDrag {
  readonly dragged: DraggedTab | undefined;
  /** Starts dragging `tabId` from the press `event`, which the drag then owns. */
  beginDrag(tabId: string, event: ReactPointerEvent<HTMLElement>): void;
  /** Whether the click now arriving only ends a drag, so it shows no tab; the answer clears as it is read. */
  consumeDraggedClick(): boolean;
}

/**
 * Drags tabs along the bar: a press travels past the start distance, marks the gap the tab would land in, and
 * the release drops it into that gap — a cancelled press puts it back, and neither release shows the tab.
 * `dropTabAt` takes the gap between the bar's boxes, the dragged tab's own box among them.
 */
export function useTabDrag(
  readGeometry: () => TabBarGeometry,
  dropTabAt: (tabId: string, gapIndex: number) => void,
): TabDrag {
  const [dragged, setDragged] = useState<DraggedTab | undefined>(undefined);
  const capture = useRef<AbortController | undefined>(undefined);
  const draggedClick = useRef(false);

  const beginDrag = useCallback(
    (tabId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== PRIMARY_BUTTON) {
        return;
      }
      const geometry = readGeometry();
      const startX = event.clientX;
      /** The gap the tab lands in, absent until the pointer has travelled far enough to be dragging at all. */
      let landingGap: number | undefined;
      draggedClick.current = false;
      /** Ends the press: the mark goes and the pointer stops reaching the drag. */
      const endDrag = (): void => {
        capture.current?.abort();
        capture.current = undefined;
        setDragged(undefined);
      };
      /** Escape puts the tab back where it was, and the release that follows shows no tab. */
      const putBackOnEscape = (key: KeyboardEvent): void => {
        if (key.key === 'Escape') {
          key.preventDefault();
          draggedClick.current = true;
          endDrag();
        }
      };
      const pointerDrag = capturePointerDrag(event, {
        onMove: (move) => {
          // A press that has become a drag stays one, however near its start the pointer comes back.
          if (landingGap === undefined && Math.abs(move.clientX - startX) < DRAG_START_DISTANCE) {
            return;
          }
          landingGap = dropIndexAt(geometry.contentX(move.clientX), geometry.boxes);
          setDragged({ tabId, markAt: dropMarkAt(landingGap, geometry.boxes) });
        },
        onRelease: () => {
          const landing = landingGap;
          draggedClick.current = landing !== undefined;
          endDrag();
          if (landing !== undefined) {
            dropTabAt(tabId, landing);
          }
        },
        onCancel: endDrag,
      });
      capture.current = pointerDrag;
      // The press's own signal, so the key listener leaves as soon as the press ends; capture marks the
      // Escape press before the chart-level Escape shortcuts run.
      window.addEventListener('keydown', putBackOnEscape, { capture: true, signal: pointerDrag.signal });
    },
    [readGeometry, dropTabAt],
  );

  const consumeDraggedClick = useCallback(() => {
    const endsDrag = draggedClick.current;
    draggedClick.current = false;
    return endsDrag;
  }, []);

  return { dragged, beginDrag, consumeDraggedClick };
}
