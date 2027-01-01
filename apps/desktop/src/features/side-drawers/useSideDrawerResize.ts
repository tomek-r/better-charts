import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { capturePointerDrag } from '../../shared/ui/pointerDrag/capturePointerDrag';
import { useSideDrawerActions, type SideDrawerId } from './SideDrawerProvider';
import { currentCompanionDock } from './companionDock';
import { SIDE_DRAWERS, type SideDrawerPlace } from './sideDrawerCatalog';
import {
  closesSideDrawer,
  clampSideDrawerWidth,
  sideDrawerMaxWidth,
  SIDE_DRAWER_KEYBOARD_STEP_PX,
} from './sideDrawerWidth';
import {
  setPreferredSideDrawerWidth,
  storePreferredSideDrawerWidth,
  useSideDrawerSpace,
  useSideDrawerWidth,
} from './sideDrawerWidthStore';

/** The primary pointer button: a drag is never a right or middle click. */
const PRIMARY_BUTTON = 0;

/** Set on the document while a drag runs, so the stylesheet can pin the cursor and drop the transitions. */
const RESIZING_CLASS = 'side-drawer-resizing';

/**
 * The drag in progress: where it pressed, the width the panel had then, and the latest width the
 * pointer asked for. That width stays unclamped, so a release below the close threshold still
 * closes the drawer the clamp would have pinned to the minimum.
 */
interface DrawerDrag {
  readonly startX: number;
  readonly startWidth: number;
  draggedWidth: number;
}

/** What the handle spreads: the panel's width range, the press that starts a drag and the keys that step it. */
export interface SideDrawerResizeHandlers {
  /** The width the panel is drawn at now. */
  readonly width: number;
  /** Widest the panel may grow beside this window and the panel of the other place. */
  readonly maxWidth: number;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * The sign a rightwards move multiplies by to widen `place`'s panel: a companion docked chartLeft is
 * gripped on its right edge and widens rightwards, every other panel is gripped on its left edge and
 * widens leftwards.
 */
function widenSign(place: SideDrawerPlace): 1 | -1 {
  return place === 'companion' && currentCompanionDock() === 'chartLeft' ? 1 : -1;
}

/** The direction an arrow key asks for: -1 leftwards, 1 rightwards, null for any other key. */
function arrowDirection(key: string): 1 | -1 | null {
  if (key === 'ArrowLeft') {
    return -1;
  }
  if (key === 'ArrowRight') {
    return 1;
  }
  return null;
}

/** The width change an arrow key asks for: a step along the edge `place`'s grip stands on, or none. */
function keyboardStep(key: string, place: SideDrawerPlace): number | null {
  const direction = arrowDirection(key);
  if (direction === null) {
    return null;
  }
  return direction * widenSign(place) * SIDE_DRAWER_KEYBOARD_STEP_PX;
}

/**
 * Resizes `drawer`'s own place from its edge: a pointer drag that follows the handle, or an
 * arrow-key step. A drag stores its width once it ends, a keystroke stores it at once, so a reload
 * always finds the last chosen width. Releasing a drag that would leave the panel narrower than the
 * close threshold closes `drawer`, which then reopens at the minimum width; a cancelled drag and the
 * keyboard never close it.
 */
export function useSideDrawerResize(drawer: SideDrawerId): SideDrawerResizeHandlers {
  const { place } = SIDE_DRAWERS[drawer];
  const width = useSideDrawerWidth(place);
  const space = useSideDrawerSpace(place);
  const { toggleDrawer } = useSideDrawerActions();
  const drag = useRef<DrawerDrag | null>(null);
  // Aborts the pointer listeners of the drag in progress, so a finished or abandoned drag leaves none behind.
  const dragListeners = useRef<AbortController | null>(null);

  /** Drops the drag's listeners and the document's drag cursor, so nothing of the drag outlives its handle. */
  const releaseDrag = useCallback(() => {
    dragListeners.current?.abort();
    dragListeners.current = null;
    drag.current = null;
    document.documentElement.classList.remove(RESIZING_CLASS);
  }, []);

  /** Ends the drag's handling and saves the width it reached: the last step of every drag. */
  const settleDrag = useCallback(() => {
    releaseDrag();
    storePreferredSideDrawerWidth(place);
  }, [place, releaseDrag]);

  /** A release settles the drag, then closes the drawer when the drag would have left it too narrow. */
  const finishResize = useCallback(() => {
    const releasedWidth = drag.current?.draggedWidth;
    settleDrag();
    if (releasedWidth !== undefined && closesSideDrawer(releasedWidth)) {
      toggleDrawer(drawer);
    }
  }, [drawer, settleDrag, toggleDrawer]);

  const followPointer = useCallback(
    (event: PointerEvent) => {
      const current = drag.current;
      if (current === null) {
        return;
      }
      // A grip on the panel's left edge widens it leftwards, one on its right edge rightwards.
      const draggedWidth = current.startWidth + widenSign(place) * (event.clientX - current.startX);
      current.draggedWidth = draggedWidth;
      setPreferredSideDrawerWidth(place, clampSideDrawerWidth(draggedWidth, space));
    },
    [place, space],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    // Only the primary button drags, and a drag already in progress owns the width until it ends.
    if (event.button !== PRIMARY_BUTTON || drag.current !== null) {
      return;
    }
    drag.current = {
      startX: event.clientX,
      startWidth: width,
      draggedWidth: width,
    };
    document.documentElement.classList.add(RESIZING_CLASS);
    dragListeners.current = capturePointerDrag(event, {
      onMove: followPointer,
      onRelease: finishResize,
      // A cancelled drag keeps the width it reached but never closes the drawer.
      onCancel: settleDrag,
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = keyboardStep(event.key, place);
    if (step === null) {
      return;
    }
    event.preventDefault();
    setPreferredSideDrawerWidth(place, clampSideDrawerWidth(width + step, space));
    storePreferredSideDrawerWidth(place);
  };

  // A drawer can close with its handle held down, so no listener may outlive the drag's element.
  useEffect(() => releaseDrag, [releaseDrag]);

  return { width, maxWidth: sideDrawerMaxWidth(space), onPointerDown, onKeyDown };
}
