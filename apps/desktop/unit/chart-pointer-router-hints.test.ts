// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ChartToolInput } from '../src/features/chart/engine/tools/toolSet';
import {
  createChartPointerRouter,
  type ChartPointerRouterDeps,
} from '../src/features/chart/engine/trading/chartPointerRouter';
import type {
  CancelChipHit,
  PositionLineHit,
  PositionOverlayState,
} from '../src/features/chart/engine/trading/positionOverlayTypes';
import type { StagedOrderState } from '../src/features/chart/engine/trading/stagedOrderOverlay';
import { InertResizeObserver } from './helpers/inertResizeObserver';

/** Where a pointer stands on the pane: jsdom answers a zero host rect, so a client point is the pane point. */
interface PointerPoint {
  readonly x: number;
  readonly y: number;
}

/** The pane frame the painter records every paint. */
const CHART_RECT = { x: 0, y: 0, width: 800, height: 600 };

/** A plausible instrument precision, which no hint reads. */
const PRICE_DIGITS = 5;

/** The tool the chart returns to when Escape cancels an active one. */
const DEFAULT_TOOL_ID = 'cursor';

/** The id of the one mouse the cases steer. */
const POINTER_ID = 1;

/** The buttons a pointer event reports: none while hovering, the primary one held from a press. */
const NO_BUTTONS = 0;
const PRIMARY_BUTTON_HELD = 1;

/** The circumscribing radius the staged painter gives a cancel chip. */
const CHIP_RADIUS = 10;

/** The ✕ chip on a position's entry row, and the ✕ chip on an order's price row. */
const CLOSE_CHIP: CancelChipHit = { id: '1001', x: 120, y: 200, r: CHIP_RADIUS };
const CANCEL_CHIP: CancelChipHit = { id: '5002', x: 140, y: 260, r: CHIP_RADIUS };

/** A stop loss line a position paints: grabbable, and offering no hint. */
const STOP_LOSS_LINE: PositionLineHit = { id: '1001', y: 300 };
const ON_STOP_LOSS: PointerPoint = { x: 400, y: STOP_LOSS_LINE.y };

/** A pane point with no chip and no line under it. */
const EMPTY_POINT: PointerPoint = { x: 600, y: 500 };

/** The point the leaving pointer stood on last: the pane's own corner. */
const LEAVING_POINT: PointerPoint = { x: 0, y: 0 };

/** The answers the fake chart's tool gives the router, which a case steers mid-test. */
interface ToolAnswers {
  placementToolActive: boolean;
  /** Whether a tool takes the move itself, the way a drawing in progress does. */
  moveTaken: boolean;
}

/** One attached router, its host, and the pointer events a case drives it with. */
interface RouterRig {
  readonly host: HTMLElement;
  readonly tool: ToolAnswers;
  /** The cell the router reads its chart from; a case may empty it. */
  readonly chart: { current: ChartController | null };
  /** Reports the pointer resting at a point, no button held. */
  moveTo(point: PointerPoint): void;
  /** Reports the primary button pressed at a point. */
  pressAt(point: PointerPoint): void;
  /** Reports a touch press at a point. */
  touchPressAt(point: PointerPoint): void;
  /** Reports a move while the primary button is still held from an earlier press. */
  dragTo(point: PointerPoint): void;
  /** Reports the pointer leaving the chart. */
  leave(): void;
  /** Stops the router routing; safe to call again after the case teardown stopped it. */
  detach(): void;
  /** The hint the host offers now: its native title, or null when it offers none. */
  hint(): string | null;
}

/** Every router attached so far, each released with its host after its case. */
const attachedRouters: Array<() => void> = [];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
});

afterEach(() => {
  for (const release of attachedRouters.splice(0)) {
    release();
  }
  vi.unstubAllGlobals();
});

/** The pointer event the host receives at a point; jsdom provides PointerEvent. */
function pointerEventOf(
  type: 'pointerdown' | 'pointermove' | 'pointerleave',
  point: PointerPoint,
  buttons: number,
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: POINTER_ID,
    pointerType: 'mouse',
    isPrimary: true,
    clientX: point.x,
    clientY: point.y,
    buttons,
  });
}

/** The touch start the host receives at a point; jsdom's Event carries the single touch through Object.assign. */
function touchStartEventAt(point: PointerPoint): Event {
  const event = new Event('touchstart', { bubbles: true, cancelable: true });
  Object.assign(event, { touches: [{ clientX: point.x, clientY: point.y }] });
  return event;
}

/** The tool input the router routes through: every command is silent, and only the two steered answers react. */
function fakeToolInput(answers: ToolAnswers): ChartToolInput {
  const silent = () => undefined;
  return {
    isPlacementToolActive: () => answers.placementToolActive,
    selectTool: silent,
    setShiftHeld: silent,
    beginPress: silent,
    pointerDown: () => false,
    pointerMove: () => answers.moveTaken,
    pointerUp: () => false,
    cancelGestures: silent,
  };
}

/** The chart surface the router reaches: the pointer readout it drives, the repaint and the tool input. */
function fakeChart(answers: ToolAnswers): ChartController {
  const silent = () => undefined;
  return {
    pointer: { move: silent, hide: silent },
    refreshOverlays: silent,
    drawings: { deleteSelected: silent },
    toolInput: fakeToolInput(answers),
  } as unknown as ChartController;
}

/** The overlay state of a chart whose pane frame spans the host and paints the hit geometry a case gives it. */
function overlayStateWith(hit: PositionOverlayState['hit']): PositionOverlayState {
  return { positions: [], orders: [], digits: PRICE_DIGITS, drag: null, hit: { chartRect: CHART_RECT, ...hit } };
}

/** Attaches a router to a fresh host over that overlay state, detaching it again after the case. */
function createRig(overlayState: PositionOverlayState): RouterRig {
  const host = document.createElement('div');
  document.body.append(host);
  const tool: ToolAnswers = { placementToolActive: false, moveTaken: false };
  const chart: { current: ChartController | null } = { current: fakeChart(tool) };
  // No staged order is on the chart, so nothing that widget paints can be grabbed under the pointer.
  const stagedOrderState: StagedOrderState = { order: null, digits: PRICE_DIGITS, hit: {} };
  const router = createChartPointerRouter(host, {
    chart,
    stagedOrderState: { current: stagedOrderState },
    positionOverlayState: { current: overlayState },
    ticket: {},
    defaultToolId: DEFAULT_TOOL_ID,
    onDefaultToolSelected: () => undefined,
  } as unknown as ChartPointerRouterDeps);
  const stopRouter = router.attach();
  let detached = false;
  const detach = () => {
    if (detached) {
      return;
    }
    detached = true;
    stopRouter();
  };
  attachedRouters.push(() => {
    detach();
    host.remove();
  });
  return {
    host,
    tool,
    chart,
    moveTo: (point) => {
      host.dispatchEvent(pointerEventOf('pointermove', point, NO_BUTTONS));
    },
    pressAt: (point) => {
      host.dispatchEvent(pointerEventOf('pointerdown', point, PRIMARY_BUTTON_HELD));
    },
    touchPressAt: (point) => {
      host.dispatchEvent(touchStartEventAt(point));
    },
    dragTo: (point) => {
      host.dispatchEvent(pointerEventOf('pointermove', point, PRIMARY_BUTTON_HELD));
    },
    leave: () => {
      host.dispatchEvent(pointerEventOf('pointerleave', LEAVING_POINT, NO_BUTTONS));
    },
    detach,
    hint: () => host.getAttribute('title'),
  };
}

/** The chips whose hint a resting pointer shows, each with the hit geometry and the point on it. */
const CHIP_HINT_CASES: readonly {
  readonly name: string;
  readonly hit: PositionOverlayState['hit'];
  readonly point: PointerPoint;
  readonly hint: string;
}[] = [
  {
    name: 'resting on a position close button shows "Close position"',
    hit: { posCloses: [CLOSE_CHIP] },
    point: CLOSE_CHIP,
    hint: 'Close position',
  },
  {
    name: 'resting on an order cancel button shows "Cancel order"',
    hit: { orderCancels: [CANCEL_CHIP] },
    point: CANCEL_CHIP,
    hint: 'Cancel order',
  },
];

for (const { name, hit, point, hint } of CHIP_HINT_CASES) {
  test(name, () => {
    const rig = createRig(overlayStateWith(hit));

    rig.moveTo(point);

    expect(rig.hint()).toBe(hint);
  });
}

test('moving from a button to the empty chart removes the title attribute', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.moveTo(EMPTY_POINT);

  expect(rig.host.hasAttribute('title')).toBe(false);
});

test('moving onto a stop loss line shows no hint', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP], slLines: [STOP_LOSS_LINE] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.moveTo(ON_STOP_LOSS);

  expect(rig.hint()).toBeNull();
});

test('a placement tool shows no hint, and removes the one shown before it was picked', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.tool.placementToolActive = true;
  rig.moveTo(CLOSE_CHIP);

  expect(rig.hint()).toBeNull();
});

test('a tool that takes the move itself removes the hint', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.tool.moveTaken = true;
  rig.moveTo(CLOSE_CHIP);

  expect(rig.hint()).toBeNull();
});

test('pressing a button removes the hint and a move over another button while pressed shows none', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP], orderCancels: [CANCEL_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.pressAt(CLOSE_CHIP);
  expect(rig.hint()).toBeNull();

  rig.dragTo(CANCEL_CHIP);
  expect(rig.hint()).toBeNull();
});

test('a touch press leaves the hint until the next move while the finger is held', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.touchPressAt(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.dragTo(CLOSE_CHIP);

  expect(rig.hint()).toBeNull();
});

test('detaching the router removes the hint shown', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.detach();

  expect(rig.hint()).toBeNull();
});

test('the pointer leaving the chart removes the hint', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  rig.leave();

  expect(rig.hint()).toBeNull();
});

test('a window blur removes the hint', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.moveTo(CLOSE_CHIP);
  expect(rig.hint()).toBe('Close position');

  window.dispatchEvent(new Event('blur'));

  expect(rig.hint()).toBeNull();
});

test('a router whose chart has gone still shows the hint of the button under the pointer', () => {
  const rig = createRig(overlayStateWith({ posCloses: [CLOSE_CHIP] }));
  rig.chart.current = null;

  rig.moveTo(CLOSE_CHIP);

  expect(rig.hint()).toBe('Close position');
});
