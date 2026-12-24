import {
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

/** How far one arrow key press moves a divider along its axis. */
const ARROW_STEP_PX = 16;

/** The px each arrow key moves a divider along its axis; a key the divider does not answer is absent. */
const ARROW_STEPS: Readonly<Record<DividerAxis, Readonly<Record<string, number>>>> = {
  x: { ArrowLeft: -ARROW_STEP_PX, ArrowRight: ARROW_STEP_PX },
  y: { ArrowUp: -ARROW_STEP_PX, ArrowDown: ARROW_STEP_PX },
};

/** One divider's drag as it runs: the sizes it started with, the pointer it follows and the frame it waits on. */
interface DividerDrag {
  readonly startSizes: ChartLayoutSizes;
  readonly startOffsetPx: number;
  readonly extentPx: number;
  /** The sizes the store was last given, so a move that changes none of them changes nothing. */
  appliedSizes: ChartLayoutSizes;
  deltaPx: number;
  frame: number | undefined;
}

/** What one divider of the grid is drawn and moved with. */
interface DividerHandleProps {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
  readonly divider: LayoutDivider;
  readonly rect: ChartPaneRect;
}

/** What the grid hands its dividers: the layout it draws and the sizes its panes hold. */
export interface LayoutDividersProps {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
}

function sameFractionList(first: readonly number[], second: readonly number[]): boolean {
  return first.length === second.length && first.every((fraction, index) => fraction === second[index]);
}

/** Whether two size records hold the very same shares for every group and every pane. */
function sameSizes(first: ChartLayoutSizes, second: ChartLayoutSizes): boolean {
  if (!sameFractionList(first.groups, second.groups) || first.panes.length !== second.panes.length) {
    return false;
  }
  return first.panes.every((paneFractions, group) => {
    const other = second.panes[group];
    return other !== undefined && sameFractionList(paneFractions, other);
  });
}

/** Where the pointer stands in the pixels of the page along the divider's axis. */
function axisOffsetPx(clientX: number, clientY: number, axis: DividerAxis): number {
  return axis === 'x' ? clientX : clientY;
}

/** The px length the divider's fractions share: the grid's width for a sideways divider, its height for the other. */
function gridExtentPx(element: HTMLElement, axis: DividerAxis): number {
  const grid = element.parentElement;
  if (grid === null) {
    return 0;
  }
  const box = grid.getBoundingClientRect();
  return axis === 'x' ? box.width : box.height;
}

/** The px one arrow key moves the divider, or zero for a key the divider does not answer. */
function arrowStepPx(key: string, axis: DividerAxis): number {
  return ARROW_STEPS[axis][key] ?? 0;
}

/** The divider's own box: its line centred on the gap, which the stylesheet thickens into the hit area. */
function dividerStyle(rect: ChartPaneRect, axis: DividerAxis): CSSProperties {
  const left = `${rect.left * 100}%`;
  const top = `${rect.top * 100}%`;
  if (axis === 'x') {
    return { left, top, height: `${rect.height * 100}%` };
  }
  return { left, top, width: `${rect.width * 100}%` };
}

/** The name a divider is read with, unique in the grid: the two panes it separates, by their place. */
function dividerLabel(divider: LayoutDivider): string {
  if (divider.kind === 'group') {
    return `Resize chart groups ${divider.index + 1} and ${divider.index + 2}`;
  }
  return `Resize panes ${divider.index + 1} and ${divider.index + 2} of chart group ${divider.group + 1}`;
}

/** The key one divider keeps across the grid's renders: the pair of panes it separates. */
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
  /** Whether an arrow key has moved the divider since the store was last told to save that move. */
  const keyMoved = useRef(false);
  const [dragging, setDragging] = useState(false);
  const axis = dividerAxis(layout, divider);
  const orientation = axis === 'x' ? 'vertical' : 'horizontal';
  const minPanePx = minPanePxOf(axis);

  // A divider that leaves the grid mid-drag leaves no listener and no pending frame behind it.
  useEffect(
    () => () => {
      captured.current?.abort();
      captured.current = undefined;
      const session = drag.current;
      drag.current = undefined;
      if (session?.frame !== undefined) {
        cancelAnimationFrame(session.frame);
      }
    },
    [],
  );

  /** The sizes a movement of `deltaPx` along the axis leads to, from the sizes `startSizes` holds. */
  const movedFrom = (startSizes: ChartLayoutSizes, deltaPx: number, extentPx: number): ChartLayoutSizes =>
    dragLayoutDivider({ layout, sizes: startSizes, divider, deltaPx, extentPx, minPanePx });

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

  /** Ends a drag: no listener on the divider and no frame still waiting to move it. */
  const endDrag = (session: DividerDrag): void => {
    drag.current = undefined;
    captured.current?.abort();
    captured.current = undefined;
    if (session.frame !== undefined) {
      cancelAnimationFrame(session.frame);
      session.frame = undefined;
    }
    setDragging(false);
  };

  /** A release keeps what the drag reached and saves it once; a drag that moved nothing saves nothing. */
  const finishDrag = (session: DividerDrag, deltaPx: number): void => {
    endDrag(session);
    const final = applyDelta(session, deltaPx);
    if (!sameSizes(final, session.startSizes)) {
      saveLayoutSizes();
    }
  };

  /** A cancelled pointer puts the sizes the drag started with back, and saves none of them. */
  const abandonDrag = (session: DividerDrag): void => {
    endDrag(session);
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

  /**
   * Takes an arrow key along the axis for the divider alone, answering the px it moves it; zero, untouched,
   * for any other key.
   */
  const swallowArrow = (event: ReactKeyboardEvent<HTMLDivElement>): number => {
    const step = arrowStepPx(event.key, axis);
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
