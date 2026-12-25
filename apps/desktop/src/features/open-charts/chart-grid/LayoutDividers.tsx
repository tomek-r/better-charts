import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { capturePointerDrag } from '../../../shared/ui/pointerDrag/capturePointerDrag';
import type { ChartLayout } from '../../chart/layout/chartLayouts';
import type { ChartLayoutSizes, ChartPaneRect } from '../../chart/layout/chartLayoutSizes';
import {
  dividerAxis,
  dragLayoutDivider,
  firstPaneSharePercent,
  layoutDividerRect,
  layoutDividers,
  minPanePxOf,
  type DividerAxis,
  type LayoutDivider,
} from '../../chart/layout/layoutDividers';
import { useResizeLayout } from '../OpenChartsProvider';

const ARROW_STEP_PX = 16;

/** The px each arrow key moves a divider along its axis; a key the divider does not answer is absent. */
const ARROW_STEPS: Readonly<Record<DividerAxis, Readonly<Record<string, number>>>> = {
  x: { ArrowLeft: -ARROW_STEP_PX, ArrowRight: ARROW_STEP_PX },
  y: { ArrowUp: -ARROW_STEP_PX, ArrowDown: ARROW_STEP_PX },
};

interface DividerDrag {
  readonly startSizes: ChartLayoutSizes;
  readonly startOffsetPx: number;
  readonly extentPx: number;
  /** The sizes the store was last given, so a move that changes none of them changes nothing. */
  appliedSizes: ChartLayoutSizes;
  deltaPx: number;
  frame: number | undefined;
}

interface DividerHandleProps {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
  readonly divider: LayoutDivider;
  readonly rect: ChartPaneRect;
}

export interface LayoutDividersProps {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
}

function sameFractionList(first: readonly number[], second: readonly number[]): boolean {
  return first.length === second.length && first.every((fraction, index) => fraction === second[index]);
}

function sameSizes(first: ChartLayoutSizes, second: ChartLayoutSizes): boolean {
  if (!sameFractionList(first.groups, second.groups) || first.panes.length !== second.panes.length) {
    return false;
  }
  return first.panes.every((paneFractions, group) => {
    const other = second.panes[group];
    return other !== undefined && sameFractionList(paneFractions, other);
  });
}

function axisOffsetPx(clientX: number, clientY: number, axis: DividerAxis): number {
  return axis === 'x' ? clientX : clientY;
}

function gridExtentPx(element: HTMLElement, axis: DividerAxis): number {
  const grid = element.parentElement;
  if (grid === null) {
    return 0;
  }
  const box = grid.getBoundingClientRect();
  return axis === 'x' ? box.width : box.height;
}

/** The divider's own box, its line centred on the gap; the stylesheet thickens it into the hit area. */
function dividerStyle(rect: ChartPaneRect, axis: DividerAxis): CSSProperties {
  const left = `${rect.left * 100}%`;
  const top = `${rect.top * 100}%`;
  if (axis === 'x') {
    return { left, top, height: `${rect.height * 100}%` };
  }
  return { left, top, width: `${rect.width * 100}%` };
}

function dividerLabel(divider: LayoutDivider): string {
  if (divider.kind === 'group') {
    return `Resize chart groups ${divider.index + 1} and ${divider.index + 2}`;
  }
  return `Resize panes ${divider.index + 1} and ${divider.index + 2} of chart group ${divider.group + 1}`;
}

function dividerKey(divider: LayoutDivider): string {
  if (divider.kind === 'group') {
    return `group-${divider.index}`;
  }
  return `pane-${divider.group}-${divider.index}`;
}

/**
 * One divider over the panes it separates: a separator the pointer drags along its axis, at most one store
 * change per animation frame and one save when it is let go, and the arrow keys move a step at a time, saving
 * once when the key comes up or when the divider loses the focus while the key is still held. A cancelled
 * pointer puts the sizes the drag started with back and saves none.
 */
function DividerHandle({ layout, sizes, divider, rect }: DividerHandleProps) {
  const { resizeLayout, saveLayoutSizes } = useResizeLayout();
  const drag = useRef<DividerDrag | undefined>(undefined);
  const captured = useRef<AbortController | undefined>(undefined);
  /** Whether an arrow key moved the divider since the store was last told to save that move. */
  const keyMoved = useRef(false);
  const [dragging, setDragging] = useState(false);
  const axis = dividerAxis(layout, divider);
  const orientation = axis === 'x' ? 'vertical' : 'horizontal';

  /** Ends a drag: the pointer listener off the divider and no frame still waiting to move it. */
  const endDrag = useCallback((session: DividerDrag | undefined): void => {
    drag.current = undefined;
    captured.current?.abort();
    captured.current = undefined;
    if (session?.frame !== undefined) {
      cancelAnimationFrame(session.frame);
      session.frame = undefined;
    }
  }, []);

  // A divider that leaves the grid mid-drag leaves no listener and no pending frame behind it.
  useEffect(
    () => () => {
      endDrag(drag.current);
    },
    [endDrag],
  );

  /** The sizes a movement of `deltaPx` along the axis leads to, from the sizes `startSizes` holds. */
  const movedFrom = (startSizes: ChartLayoutSizes, deltaPx: number, extentPx: number): ChartLayoutSizes =>
    dragLayoutDivider({ layout, sizes: startSizes, divider, deltaPx, extentPx, minPanePx: minPanePxOf(axis) });

  /** Puts the drag's movement in the store unless the store already holds it. */
  const applyDelta = (session: DividerDrag, deltaPx: number): ChartLayoutSizes => {
    const next = movedFrom(session.startSizes, deltaPx, session.extentPx);
    if (!sameSizes(next, session.appliedSizes)) {
      session.appliedSizes = next;
      resizeLayout(layout.id, next);
    }
    return next;
  };

  /** Waits for the coming frame to put the drag's latest movement in the store, one change per frame. */
  const scheduleDelta = (session: DividerDrag): void => {
    if (session.frame !== undefined) {
      return;
    }
    session.frame = requestAnimationFrame(() => {
      session.frame = undefined;
      if (drag.current !== session) {
        return;
      }
      applyDelta(session, session.deltaPx);
    });
  };

  const finishDrag = (session: DividerDrag, deltaPx: number): void => {
    endDrag(session);
    setDragging(false);
    const final = applyDelta(session, deltaPx);
    if (!sameSizes(final, session.startSizes)) {
      saveLayoutSizes();
    }
  };

  const abandonDrag = (session: DividerDrag): void => {
    endDrag(session);
    setDragging(false);
    if (!sameSizes(session.appliedSizes, session.startSizes)) {
      resizeLayout(layout.id, session.startSizes);
    }
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || drag.current !== undefined) {
      return;
    }
    const session: DividerDrag = {
      startSizes: sizes,
      startOffsetPx: axisOffsetPx(event.clientX, event.clientY, axis),
      extentPx: gridExtentPx(event.currentTarget, axis),
      appliedSizes: sizes,
      deltaPx: 0,
      frame: undefined,
    };
    drag.current = session;
    setDragging(true);
    captured.current = capturePointerDrag(event, {
      onMove: (move) => {
        session.deltaPx = axisOffsetPx(move.clientX, move.clientY, axis) - session.startOffsetPx;
        scheduleDelta(session);
      },
      onRelease: (release) => {
        finishDrag(session, axisOffsetPx(release.clientX, release.clientY, axis) - session.startOffsetPx);
      },
      onCancel: () => {
        abandonDrag(session);
      },
    });
  };

  /** Answers the px an arrow key along the axis moves the divider, zero and untouched for any other key. */
  const swallowArrow = (event: ReactKeyboardEvent<HTMLDivElement>): number => {
    const step = ARROW_STEPS[axis][event.key] ?? 0;
    if (step === 0) {
      return 0;
    }
    // The chart's window listeners answer arrow keys themselves, so the divider keeps its own out of them.
    event.preventDefault();
    event.stopPropagation();
    return step;
  };

  const pressArrow = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = swallowArrow(event);
    if (step === 0) {
      return;
    }
    const next = movedFrom(sizes, step, gridExtentPx(event.currentTarget, axis));
    if (sameSizes(next, sizes)) {
      return;
    }
    keyMoved.current = true;
    resizeLayout(layout.id, next);
  };

  /** Saves the sizes an arrow key moved the divider to, once: a key release or a lost focus both come here. */
  const saveKeyMove = (): void => {
    if (!keyMoved.current) {
      return;
    }
    keyMoved.current = false;
    saveLayoutSizes();
  };

  const releaseArrow = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (swallowArrow(event) === 0) {
      return;
    }
    saveKeyMove();
  };

  const classes = ['chart-grid-divider', `chart-grid-divider-${orientation}`];
  if (dragging) {
    classes.push('chart-grid-divider-dragging');
  }
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={dividerLabel(divider)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={firstPaneSharePercent(layout, sizes, divider)}
      tabIndex={0}
      className={classes.join(' ')}
      style={dividerStyle(rect, axis)}
      onPointerDown={startDrag}
      onKeyDown={pressArrow}
      onKeyUp={releaseArrow}
      onBlur={saveKeyMove}
    />
  );
}

/**
 * The grid's dividers, one separator per neighbouring pair of panes, drawn over the panes they separate.
 * The caller keys them by the layout, so a layout change drops every drag the old layout's dividers held.
 */
export function LayoutDividers({ layout, sizes }: LayoutDividersProps) {
  return (
    <>
      {layoutDividers(layout).map((divider) => {
        const rect = layoutDividerRect(layout, sizes, divider);
        if (rect === undefined) {
          return null;
        }
        return <DividerHandle key={dividerKey(divider)} layout={layout} sizes={sizes} divider={divider} rect={rect} />;
      })}
    </>
  );
}
