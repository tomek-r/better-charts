import { test, expect } from '@playwright/test';
import { createTradingOverlayGestures } from '../src/features/chart/engine/trading/tradingOverlayGestures';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from '../src/features/chart/engine/trading/tradingDisplayOptions';
import {
  LINE_DRAG_THRESHOLD,
  type PositionOverlayState,
} from '../src/features/chart/engine/trading/positionOverlayTypes';
import type { TradingGestureWorkspace } from '../src/features/chart/engine/trading/gestureWorkspace';

/**
 * What a press on a position or order mark does to the account when the marks are hidden before the button
 * comes up. The gestures read everything they hit-test from the overlay state, so no browser is needed.
 */

/** The position and the pending order these cases act on. */
const POSITION_ID = '885001';
const ORDER_ID = '990001';

/** The chart frame the gestures hit-test against. */
const CHART_RECT = { x: 0, y: 0, width: 600, height: 400 };
/** Chart-frame heights of the pressed marks, and the x the lines are pressed at. */
const SL_LINE_Y = 120;
const ORDER_LINE_Y = 320;
const LINE_PRESS_X = 400;
/** The position's ✕ chip, at a height of its own so no line can claim the press. */
const CLOSE_CHIP = { id: POSITION_ID, x: 60, y: 200, r: 10 };

/** The price the fake viewport's unclamped inverse transform reports at a chart-frame y. */
const ENTRY_PRICE = 1.0855;
const PRICE_STEP = 0.0001;
const priceAt = (y: number) => ENTRY_PRICE + y * PRICE_STEP;

/** Vertical travel of a drag: well past the threshold a press must pass before its drag tracks. */
const DRAG_DISTANCE = LINE_DRAG_THRESHOLD * 4;

/** The pointer the release reports, so the gestures let go of the capture they took. */
const RELEASE_EVENT = { pointerId: 1 };

/** A chart host stand-in: the gestures only release a pointer capture on it. */
const FAKE_HOST = { releasePointerCapture: () => undefined } as unknown as HTMLElement;

/** The account actions a position or order gesture can send. */
type AccountAction =
  'orderModify' | 'orderLevelModify' | 'positionModify' | 'levelClear' | 'close' | 'reverse' | 'cancel';

/** One call the gestures sent to the account: the action and the arguments it was given, unchanged. */
interface AccountCall {
  readonly name: AccountAction;
  readonly args: readonly unknown[];
}

interface Harness {
  /** The overlay state the gestures read; a test hides the marks through `hideMarks`. */
  state: PositionOverlayState;
  /** Every call the gestures sent to the account, in order. */
  calls: AccountCall[];
  /** Presses the stop loss on its painted line and drags it down, without releasing. */
  startStopLossDrag(): void;
  /** Presses the pending order on its painted line and drags it down, without releasing. */
  startOrderLineDrag(): void;
  /** Presses the position's ✕ chip, without releasing. */
  startCloseChipPress(): void;
  /** Hides every position and order mark, the way the Trading settings and the rail's hide switch do. */
  hideMarks(): void;
  /** Releases the gesture in flight, the way the chart's pointerup handler ends both grabs. */
  release(): void;
}

function buildHarness(): Harness {
  const calls: AccountCall[] = [];
  const record = (name: AccountAction, ...args: unknown[]) => {
    calls.push({ name, args });
  };
  const state: PositionOverlayState = {
    positions: [{ id: POSITION_ID, side: 'buy', volume: '1', entry: ENTRY_PRICE }],
    orders: [{ id: ORDER_ID, side: 'sell', price: priceAt(ORDER_LINE_Y), quantity: '1', label: 'LIMIT' }],
    displayOptions: DEFAULT_TRADING_DISPLAY_OPTIONS,
    digits: 4,
    drag: null,
    hit: {
      labels: [],
      chartRect: CHART_RECT,
      toPrice: priceAt,
      orderLines: [{ id: ORDER_ID, y: ORDER_LINE_Y }],
      slLines: [{ id: POSITION_ID, y: SL_LINE_Y }],
      posCloses: [CLOSE_CHIP],
    },
  };
  const workspace: TradingGestureWorkspace = {
    positionOverlayState: { current: state },
    chart: { current: { refreshOverlays: () => undefined } } as unknown as TradingGestureWorkspace['chart'],
    applyOrderModify: (payload) => record('orderModify', payload),
    applyOrderLevelModify: (payload) => record('orderLevelModify', payload),
    applyPositionModify: (payload) => record('positionModify', payload),
    applyLevelClear: (level, targetKey) => record('levelClear', level, targetKey),
    closeActionsRef: {
      current: {
        close: (positionId) => record('close', positionId),
        reverse: (positionId) => record('reverse', positionId),
        cancel: (orderId) => record('cancel', orderId),
      },
    },
    partialCloseChipPortRef: { current: undefined },
  };
  const gestures = createTradingOverlayGestures(FAKE_HOST, workspace);
  /** The grab the chart resolves at a pane point: the marks are painted there, so it must find one. */
  const grabAt = (x: number, y: number) => {
    const grab = gestures.resolveGrab(x, y);
    if (!grab) {
      throw new Error(`no position or order mark painted at ${x}, ${y}`);
    }
    return grab;
  };
  /** Presses the line painted at a height and drags it, leaving the release to the case. */
  const startLineDrag = (lineY: number) => {
    gestures.startPointer(grabAt(LINE_PRESS_X, lineY), LINE_PRESS_X, lineY, false);
    gestures.applyLineDrag(lineY + DRAG_DISTANCE);
  };
  return {
    state,
    calls,
    startStopLossDrag() {
      startLineDrag(SL_LINE_Y);
    },
    startOrderLineDrag() {
      startLineDrag(ORDER_LINE_Y);
    },
    startCloseChipPress() {
      gestures.startPointer(grabAt(CLOSE_CHIP.x, CLOSE_CHIP.y), CLOSE_CHIP.x, CLOSE_CHIP.y, false);
    },
    hideMarks() {
      state.displayOptions = { ...DEFAULT_TRADING_DISPLAY_OPTIONS, positionsAndOrders: false };
    },
    release() {
      gestures.finishLineDrag(RELEASE_EVENT, true);
      gestures.finishChip(RELEASE_EVENT, true);
    },
  };
}

/** One gesture whose release must leave the account alone while its marks are hidden. */
interface GestureCase {
  /** What the gesture is, in the words of the test names. */
  readonly name: string;
  /** Begins the gesture on painted marks and leaves it in flight, unreleased. */
  readonly begin: (harness: Harness) => void;
  /** The one call the release sends while the marks stay shown. */
  readonly sent: AccountCall;
}

const GESTURE_CASES: readonly GestureCase[] = [
  {
    name: 'a stop loss drag',
    begin: (harness) => harness.startStopLossDrag(),
    sent: {
      name: 'positionModify',
      args: [{ positionId: POSITION_ID, stopLoss: priceAt(SL_LINE_Y + DRAG_DISTANCE) }],
    },
  },
  {
    name: 'a pending order drag',
    begin: (harness) => harness.startOrderLineDrag(),
    sent: {
      name: 'orderModify',
      args: [{ orderId: ORDER_ID, newPrice: priceAt(ORDER_LINE_Y + DRAG_DISTANCE), autoDispatch: true }],
    },
  },
  {
    name: 'a close chip press',
    begin: (harness) => harness.startCloseChipPress(),
    sent: { name: 'close', args: [POSITION_ID] },
  },
];

for (const gesture of GESTURE_CASES) {
  test(`${gesture.name} sends nothing and leaves no preview when the marks hide before the release`, () => {
    const harness = buildHarness();
    gesture.begin(harness);
    harness.hideMarks();
    harness.release();
    expect(harness.calls).toEqual([]);
    expect(harness.state.drag).toBeNull();
  });

  test(`${gesture.name} sends its one call while the marks stay shown`, () => {
    const harness = buildHarness();
    gesture.begin(harness);
    harness.release();
    // `toEqual` ignores the keys a call leaves undefined, so the whole list compares as the one call it sent.
    expect(harness.calls).toEqual([gesture.sent]);
  });
}
