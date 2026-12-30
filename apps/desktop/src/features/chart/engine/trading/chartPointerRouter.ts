import { createStagedOrderGestures, type StagedOrderGestureTicket } from './stagedOrderGestures';
import { chipHintFor, showChipHint } from './tradingChipHints';
import { createTradingOverlayGestures } from './tradingOverlayGestures';
import type { StagedGestureWorkspace, TradingGestureWorkspace } from './gestureWorkspace';
import type { TradingLabelHit } from './labels/tradingLabelTypes';
import { orderOverlayId } from './overlayIds';
import { TRADING_GRAB, type PositionLineHit, type PositionOverlayState } from './positionOverlayTypes';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from './tradingDisplayOptions';

/** The `button` a pointer press reports for the primary button: left on a mouse, contact on a touch or pen. */
const PRIMARY_POINTER_BUTTON = 0;

/** Whether a pane point falls inside a painted label's rectangle. */
function containsLabel(row: TradingLabelHit, x: number, y: number): boolean {
  return x >= row.x && x <= row.x + row.w && y >= row.y && y <= row.y + row.h;
}

/** Whether a pane point is close enough to a painted line to count as hovering it. */
function lineAt(lines: readonly PositionLineHit[] | undefined, y: number): PositionLineHit | undefined {
  return lines?.find((line) => Math.abs(y - line.y) <= TRADING_GRAB);
}

/** Whether a pane point falls inside the painted frame; an unpainted frame imposes no bounds. */
function inChartRect(
  rect: { x: number; y: number; width: number; height: number } | undefined,
  x: number,
  y: number,
): boolean {
  if (!rect) {
    return true;
  }
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** React-side collaborators of the router; the engine never imports the tool registry or the stores. */
export type ChartPointerRouterDeps = StagedGestureWorkspace &
  TradingGestureWorkspace & {
    ticket: StagedOrderGestureTicket;
    /** Tool the chart returns to when Escape cancels the active tool. */
    defaultToolId: string;
    /** Mirrors the chart's return to the default tool in the React tool selection. */
    onDefaultToolSelected: () => void;
  };

type ListenerOptions = boolean | { capture: boolean; passive: boolean };

/** One subscription whose subscribe and release calls come from the same entry, so they cannot drift apart. */
function subscription(subscribe: () => void, release: () => void) {
  return { attach: subscribe, detach: release };
}

/** One host listener whose add and remove calls come from the same entry, so they cannot drift apart. */
function hostListener<EventName extends keyof HTMLElementEventMap>(
  host: HTMLElement,
  type: EventName,
  handler: (event: HTMLElementEventMap[EventName]) => void,
  options?: ListenerOptions,
) {
  return subscription(
    () => host.addEventListener(type, handler, options),
    () => host.removeEventListener(type, handler, options),
  );
}

/**
 * Routes the chart host's pointer, touch and key events to three independent grab states: staged-widget
 * drags, custom-overlay line drags (library TradingDragHandler parity) and custom-overlay chip clicks,
 * with the active chart tool taking precedence on placement.
 */
export function createChartPointerRouter(host: HTMLElement, deps: ChartPointerRouterDeps) {
  const { chart, stagedOrderState, positionOverlayState, defaultToolId, onDefaultToolSelected } = deps;
  let toolGesture = false;
  const staged = createStagedOrderGestures(host, { stagedOrderState, chart }, deps.ticket);
  const trading = createTradingOverlayGestures(host, deps);
  // Paint and pointer hit tests share the chart host CSS-pixel frame. Hit tests run inside
  // `pointermove` (60–120fps), so the rect is measured once per layout change instead of once per
  // event: `getBoundingClientRect()` flushes pending layout and would force a reflow on every move.
  let cachedRect: DOMRect | null = null;
  const invalidateRect = () => {
    cachedRect = null;
  };
  const frameRect = () => {
    cachedRect ??= host.getBoundingClientRect();
    return cachedRect;
  };
  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = frameRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  /** Pane-local point of a one-finger touch; multi-touch is left to the library's pinch handling. */
  const singleTouchPoint = (event: TouchEvent) =>
    event.touches.length === 1 ? localPoint(event.touches[0]) : undefined;
  /** A custom gesture owns this event: the chart's own handlers must not also act on it. */
  const claimEvent = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  let labelDragOffset = 0;
  const labelAt = (x: number, y: number) =>
    [...(positionOverlayState.current.hit.labels ?? []), ...(stagedOrderState.current.hit.labels ?? [])].find((row) =>
      containsLabel(row, x, y),
    );
  const setLabelDragOffset = (row: ReturnType<typeof labelAt>, y: number) => {
    labelDragOffset = row && Math.abs(row.y + row.h / 2 - row.lineY) > 1 ? y - row.lineY : 0;
  };
  /**
   * Whether a pane point lies in the gap between a group's entry row and one of its
   * floating SL/TP handles: the handles drift away from the row, so the union box of
   * the two keeps the group hovered while the pointer crosses between them.
   */
  const inFloatingHandleBridge = (hit: PositionOverlayState['hit'], groupId: string, x: number, y: number): boolean => {
    const entry = hit.labels?.find((row) => row.id === groupId && row.level === 'entry');
    if (!entry) {
      return false;
    }
    for (const h of [...(hit.slHandles ?? []), ...(hit.tpHandles ?? [])]) {
      if (h.id !== groupId) {
        continue;
      }
      const left = Math.min(entry.x, h.x);
      const right = Math.max(entry.x + entry.w, h.x + h.w);
      const top = Math.min(entry.y, h.y);
      const bottom = Math.max(entry.y + entry.h, h.y + h.h);
      if (x >= left && x <= right && y >= top && y <= bottom) {
        return true;
      }
    }
    return false;
  };
  /**
   * The group whose row or line sits under the pointer: `tradingControls: 'hover'`
   * keeps its controls drawn only while the pointer stays on it.
   */
  const resolveHoveredGroupId = (x: number, y: number): string | null => {
    const state = positionOverlayState.current;
    const display = state.displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS;
    if (!display.positionsAndOrders || display.tradingControls !== 'hover') {
      return null;
    }
    if (!inChartRect(state.hit.chartRect, x, y)) {
      return null;
    }
    const label = state.hit.labels?.find((row) => containsLabel(row, x, y));
    if (label) {
      return label.id;
    }
    const priceLine =
      lineAt(state.hit.positionLines, y) ?? lineAt(state.hit.slLines, y) ?? lineAt(state.hit.tpLines, y);
    if (priceLine) {
      return priceLine.id;
    }
    const orderLine = lineAt(state.hit.orderLines, y);
    if (orderLine) {
      return orderOverlayId(orderLine.id);
    }
    // Nothing painted under the pointer: stay on the group while it bridges its
    // entry row and a floating SL/TP handle, so the revealed controls do not flicker
    // as the pointer crosses the empty gap between them.
    if (state.hoveredGroupId && inFloatingHandleBridge(state.hit, state.hoveredGroupId, x, y)) {
      return state.hoveredGroupId;
    }
    return null;
  };
  /**
   * Hit-tests the label under the pointer and what it grabs: a staged-order
   * target first, otherwise (only then) a live trading overlay.
   */
  const locateGrab = (x: number, y: number) => {
    const row = labelAt(x, y);
    setLabelDragOffset(row, y);
    let target = row ? null : staged.resolveGrab(x, y);
    if (row?.source === 'staged') {
      target = staged.resolveLabelGrab(row.level, x, y);
    }
    if (target) {
      return { target, overlay: null };
    }
    let overlay = row ? null : trading.resolveGrab(x, y);
    if (row?.source === 'trading') {
      overlay = trading.resolveLabelGrab(row, x, y);
    }
    return { target: null, overlay };
  };
  /**
   * Whether a press at that point lands on a staged order or a trading overlay, whose levels a Shift drag
   * moves. Only a Shift press asks, so a plain press pays nothing new for the answer.
   */
  const landsOnOrderOverlay = (x: number, y: number): boolean => {
    const { target, overlay } = locateGrab(x, y);
    return target !== null || overlay !== null;
  };
  /** The hint under a resting pointer: none while a placement tool owns the next press. */
  const showHintUnderPointer = (x: number, y: number) => {
    if (chart.current?.toolInput.isPlacementToolActive()) {
      showChipHint(host, null);
      return;
    }
    showChipHint(host, chipHintFor(locateGrab(x, y).overlay));
  };
  /** Ends the staged drag, the line drag and the chip press; only a release dispatches. */
  const finishAllGestures = (event: { pointerId?: number }, dispatch: boolean) => {
    staged.endDrag(event);
    trading.finishLineDrag(event, dispatch);
    trading.finishChip(event, dispatch);
  };

  const onPointerDown = (event: PointerEvent) => {
    invalidateRect(); // a press starts a drag: measure before any hover-cached frame is reused
    showChipHint(host, null);
    const { x, y } = localPoint(event);
    chart.current?.toolInput.beginPress(x, y, {
      shiftHeld: event.shiftKey,
      primaryButton: event.button === PRIMARY_POINTER_BUTTON,
      onOrderOverlay: event.shiftKey && landsOnOrderOverlay(x, y),
    });
    host.focus({ preventScroll: true });
    if (chart.current?.toolInput.isPlacementToolActive() && chart.current.toolInput.pointerDown(x, y)) {
      toolGesture = true;
      claimEvent(event);
      host.setPointerCapture(event.pointerId);
      return;
    }
    const { target, overlay } = locateGrab(x, y);
    if (target) {
      if (staged.applyGrab(target, event)) {
        try {
          host.setPointerCapture(event.pointerId);
        } catch {
          /* capture unsupported */
        }
      }
      return;
    }
    if (!overlay) {
      if (chart.current?.toolInput.pointerDown(x, y)) {
        toolGesture = true;
        claimEvent(event);
        host.setPointerCapture(event.pointerId);
      }
      return;
    }
    const positionChip = overlay.kind === 'posClose' || overlay.kind === 'posPartial' || overlay.kind === 'posReverse';
    if (positionChip && event.button !== 0) {
      return; // secondary buttons never act on a press; right-click is handled by `contextmenu`
    }
    event.stopPropagation();
    event.preventDefault(); // suppresses the compat mousedown → chart pan/draw never starts
    trading.startPointer(overlay, x, overlay.kind === 'line' ? y - labelDragOffset : y, event.shiftKey);
    try {
      host.setPointerCapture(event.pointerId);
    } catch {
      /* capture unsupported */
    }
  };
  const onContextMenu = (event: MouseEvent) => {
    const { x, y } = localPoint(event);
    if (trading.openPartialMenuFor(locateGrab(x, y).overlay)) {
      claimEvent(event);
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    const { x, y } = localPoint(event);
    chart.current?.toolInput.setShiftHeld(event.shiftKey);
    // Pointer labels follow every tool without consuming events or taking
    // ownership from the gesture paths below.
    chart.current?.pointer.move(x, y);
    if (chart.current?.toolInput.pointerMove(x, y)) {
      event.stopPropagation();
      showChipHint(host, null);
      return;
    }
    if (!staged.active && !trading.lineActive && !trading.chipActive) {
      const nextHovered = resolveHoveredGroupId(x, y);
      if ((positionOverlayState.current.hoveredGroupId ?? null) !== nextHovered) {
        positionOverlayState.current.hoveredGroupId = nextHovered;
        chart.current?.refreshOverlays();
      }
      showHintUnderPointer(x, y);
      return;
    }
    showChipHint(host, null);
    // Self-heal: button released outside our tracking (missed pointerup /
    // lost capture) — a stuck grab would swallow every later event.
    if (event.buttons === 0) {
      finishAllGestures(event, false);
      return;
    }
    if (trading.chipActive) {
      trading.trackChip(x, y);
      return;
    }
    event.stopPropagation();
    if (staged.active) {
      staged.applyDrag(y - labelDragOffset, event.shiftKey);
    } else {
      trading.applyLineDrag(y - labelDragOffset, event.shiftKey);
    }
  };
  // Leaving the chart drops the pointer readout (and the active tool's hover): they
  // have no meaning once there is no pointer over the pane to point at.
  const onPointerLeave = () => {
    showChipHint(host, null);
    chart.current?.pointer.hide();
    if (positionOverlayState.current.hoveredGroupId != null) {
      positionOverlayState.current.hoveredGroupId = null;
      chart.current?.refreshOverlays();
    }
  };
  const onPointerUp = (event: PointerEvent) => {
    chart.current?.toolInput.pointerUp('released');
    toolGesture = false;
    finishAllGestures(event, true);
  };
  const onPointerCancel = (event: PointerEvent) => {
    chart.current?.toolInput.pointerUp('cancelled');
    toolGesture = false;
    finishAllGestures(event, false);
  };
  // Suppress compatibility TouchEvents only while a custom gesture owns
  // capture; otherwise the library handles native touch pan and pinch.
  const onTouchStart = (event: TouchEvent) => {
    invalidateRect(); // same fresh measurement for a touch-born drag
    if (toolGesture || staged.active || trading.lineActive || trading.chipActive) {
      claimEvent(event);
      return;
    }
    const point = singleTouchPoint(event);
    if (!point) {
      return;
    }
    const { x, y } = point;
    const { target, overlay } = locateGrab(x, y);
    if (target) {
      staged.applyGrab(target, event);
      return;
    }
    if (!overlay) {
      return;
    }
    claimEvent(event);
    trading.startTouch(overlay, x, overlay.kind === 'line' ? y - labelDragOffset : y);
  };
  const onTouchMove = (event: TouchEvent) => {
    if (toolGesture) {
      claimEvent(event);
      return;
    }
    const point = singleTouchPoint(event);
    if (!point) {
      return;
    }
    const { x, y } = point;
    if (trading.chipActive) {
      trading.trackChip(x, y);
      claimEvent(event);
      return;
    }
    if (staged.active) {
      claimEvent(event);
      staged.applyDrag(y - labelDragOffset);
      return;
    }
    if (!trading.lineActive) {
      return;
    }
    claimEvent(event);
    trading.applyLineDrag(y - labelDragOffset);
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (!staged.active && !trading.lineActive && !trading.chipActive) {
      return;
    }
    claimEvent(event);
    staged.reset(); // staged widget writes ticket fields live — nothing to dispatch
    trading.finishLineDrag({}, true);
    trading.finishChip({}, true);
  };
  const onTouchCancel = () => {
    staged.reset();
    trading.finishLineDrag({}, false);
    trading.finishChip({}, false);
    chart.current?.toolInput.pointerUp('cancelled');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== host) {
      return;
    }
    if (event.key === 'Escape') {
      toolGesture = false;
      staged.reset();
      trading.finishLineDrag({}, false);
      trading.finishChip({}, false);
      chart.current?.toolInput.cancelGestures();
      chart.current?.toolInput.selectTool(defaultToolId);
      onDefaultToolSelected();
      event.preventDefault();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      chart.current?.drawings.deleteSelected();
      event.preventDefault();
    }
  };

  const nonPassiveCapture = { capture: true, passive: false };
  const passive = { capture: false, passive: true };
  const passiveCapture = { capture: true, passive: true };
  /** A viewport event that can move the host without touching its own size: drop the cached frame. */
  const viewportInvalidation = (type: 'resize' | 'scroll', options: ListenerOptions) =>
    subscription(
      () => window.addEventListener(type, invalidateRect, options),
      () => window.removeEventListener(type, invalidateRect, options),
    );
  const listeners = [
    hostListener(host, 'keydown', onKeyDown),
    hostListener(host, 'pointerdown', onPointerDown, true),
    hostListener(host, 'contextmenu', onContextMenu),
    hostListener(host, 'pointermove', onPointerMove),
    hostListener(host, 'pointerleave', onPointerLeave),
    // Focus leaving the app leaves no pointer over the pane either, so the readout and hover clear too.
    subscription(
      () => window.addEventListener('blur', onPointerLeave),
      () => window.removeEventListener('blur', onPointerLeave),
    ),
    hostListener(host, 'pointerup', onPointerUp),
    hostListener(host, 'pointercancel', onPointerCancel),
    hostListener(host, 'lostpointercapture', onPointerCancel),
    hostListener(host, 'touchstart', onTouchStart, nonPassiveCapture),
    hostListener(host, 'touchmove', onTouchMove, nonPassiveCapture),
    hostListener(host, 'touchend', onTouchEnd, nonPassiveCapture),
    hostListener(host, 'touchcancel', onTouchCancel, nonPassiveCapture),
  ];
  // The cached frame only holds until the next layout change: observing the host catches the pane's own
  // resizes, the window listeners catch viewport resizes and scrolls (capture also sees the pane moving
  // inside a scrollable ancestor), and a press measures fresh on top of that.
  const rectObserver = new ResizeObserver(invalidateRect);
  const invalidations = [
    subscription(
      () => rectObserver.observe(host),
      () => rectObserver.disconnect(),
    ),
    hostListener(host, 'pointerenter', invalidateRect),
    viewportInvalidation('resize', passive),
    viewportInvalidation('scroll', passiveCapture),
  ];
  const bindings = [...listeners, ...invalidations];
  return {
    /** Starts routing; the returned function stops it again. */
    attach(): () => void {
      for (const binding of bindings) {
        binding.attach();
      }
      return () => {
        for (const binding of bindings) {
          binding.detach();
        }
        showChipHint(host, null);
        invalidateRect();
      };
    },
  };
}
