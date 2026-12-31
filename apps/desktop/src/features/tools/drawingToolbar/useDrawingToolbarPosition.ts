import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * Where the panel stands in the frame it hangs in: the centred default, or a dragged place kept as shares of
 * the room the frame leaves around the panel. A share moves the panel with the frame when the frame resizes.
 */
export type DrawingToolbarPosition =
  { readonly anchor: 'topCentre' } | { readonly anchor: 'dragged'; readonly across: number; readonly down: number };

/** How a panel's place outlives its component: where it starts and where each place it is left at is written. */
export interface DrawingToolbarPlacement {
  readonly initial: DrawingToolbarPosition;
  readonly store: (position: DrawingToolbarPosition) => void;
}

/**
 * The panel's place as inline styles: the dragged shares, or centred over the frame's top edge. The left share
 * is of the frame and the translate share is of the panel, so the panel stands at share * (frame size - panel
 * size), always inside the frame, and moves by itself when the frame is resized.
 */
export function framePanelStyle(position: DrawingToolbarPosition, defaultTopPx: number): CSSProperties {
  if (position.anchor === 'dragged') {
    const acrossPercent = position.across * 100;
    const downPercent = position.down * 100;
    return {
      left: `${acrossPercent}%`,
      top: `${downPercent}%`,
      transform: `translate(-${acrossPercent}%, -${downPercent}%)`,
    };
  }
  return { left: '50%', top: defaultTopPx, transform: 'translateX(-50%)' };
}

/** The grip button's drag handlers, spread onto the button. */
export interface GripHandlers {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}

/** The drag in progress: the pointer that owns it, where it grabbed the panel, and how far the panel may go. */
interface GripDrag {
  readonly pointerId: number;
  readonly grabX: number;
  readonly grabY: number;
  readonly frameLeft: number;
  readonly frameTop: number;
  readonly farthestLeft: number;
  readonly farthestTop: number;
}

/** One offset as a share of the farthest it may go: no room is 0, otherwise the offset is kept in 0..farthest. */
function offsetShare(offset: number, farthest: number): number {
  if (farthest <= 0) {
    return 0;
  }
  return Math.min(Math.max(offset, 0), farthest) / farthest;
}

/**
 * Drags a panel by its grip inside the frame it hangs in. It starts centred at the top edge, follows the
 * pointer from there, and stops at the frame's edges. The place is kept as shares of the room the frame leaves
 * around the panel, so a resize moves the panel with the frame and it never leaves the visible area. Without a
 * `placement` the place it was left lives in component state alone, so it is remembered for the session and
 * never stored; with one, the panel starts where the placement says and every dragged place is written back to it.
 */
export function useDrawingToolbarPosition(
  panel: HTMLElement | null,
  placement?: DrawingToolbarPlacement,
): {
  position: DrawingToolbarPosition;
  gripHandlers: GripHandlers;
} {
  const [position, setPosition] = useState<DrawingToolbarPosition>(placement?.initial ?? { anchor: 'topCentre' });
  const drag = useRef<GripDrag | null>(null);

  const store = placement?.store;
  useEffect(() => {
    // The centred default is not a place to keep: only where the user dragged it is worth writing.
    if (store !== undefined && position.anchor === 'dragged') {
      store(position);
    }
  }, [position, store]);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // The panel is absolutely positioned inside the chart frame, so that frame is its offsetParent.
    const frame = panel?.offsetParent;
    if (!panel || !(frame instanceof HTMLElement)) {
      return;
    }
    const frameRect = frame.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const nextDrag: GripDrag = {
      pointerId: event.pointerId,
      grabX: event.clientX - panelRect.left,
      grabY: event.clientY - panelRect.top,
      frameLeft: frameRect.left,
      frameTop: frameRect.top,
      farthestLeft: frame.clientWidth - panel.offsetWidth,
      farthestTop: frame.clientHeight - panel.offsetHeight,
    };
    drag.current = nextDrag;
    event.currentTarget.setPointerCapture(event.pointerId);
    // The drag continues from where the panel stands now, its centred default included.
    setPosition({
      anchor: 'dragged',
      across: offsetShare(panelRect.left - frameRect.left, nextDrag.farthestLeft),
      down: offsetShare(panelRect.top - frameRect.top, nextDrag.farthestTop),
    });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) {
      return;
    }
    const offsetLeft = event.clientX - current.frameLeft - current.grabX;
    const offsetTop = event.clientY - current.frameTop - current.grabY;
    setPosition({
      anchor: 'dragged',
      across: offsetShare(offsetLeft, current.farthestLeft),
      down: offsetShare(offsetTop, current.farthestTop),
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = null;
    }
  };

  return {
    position,
    gripHandlers: { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag },
  };
}
