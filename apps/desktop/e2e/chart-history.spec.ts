import { expect, test } from '@playwright/test';
import {
  DEFAULT_CHART_SETTINGS,
  withPriceBarsHidden,
  type ChartSettings,
} from '../src/features/chart/chartSettings/chartSettings';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import type { ChartDrawingRecord } from '../src/features/chart/engine/drawings/drawingRecord';
import { ChartHistories, type ChartHistoryState } from '../src/features/chart/history/chartHistory';

const PROFILE_TOOL_ID = 'fixed-range-volume-profile';
const SCOPE = 'chart-1:account-1:BTCUSDT';
const OTHER_SCOPE = 'chart-2:account-1:ETHUSDT';
const SETTINGS_SHOWN = withPriceBarsHidden(DEFAULT_CHART_SETTINGS, false);
const SETTINGS_HIDDEN = withPriceBarsHidden(DEFAULT_CHART_SETTINGS, true);
const STEP_COUNT = 500;

function drawing(id: string): ChartDrawingRecord {
  return {
    id,
    toolId: PROFILE_TOOL_ID,
    locked: false,
    visible: true,
    belowBars: false,
    timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
    settings: {},
    points: [{ timeMs: 1, price: null }],
  };
}

function historyState(
  drawings: readonly ChartDrawingRecord[],
  settings: ChartSettings = SETTINGS_SHOWN,
): ChartHistoryState {
  return { drawings, settings };
}

function drawingById(state: ChartHistoryState, id: string): ChartDrawingRecord {
  const found = state.drawings.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`missing drawing ${id}`);
  }
  return found;
}

function requireHistoryState(found: ChartHistoryState | null): ChartHistoryState {
  if (found === null) {
    throw new Error('expected a history state');
  }
  return found;
}

function stepState(index: number): ChartHistoryState {
  return historyState([drawing(`drawing-${index}`)]);
}

function expectNothingToUndoOrRedo(histories: ChartHistories): void {
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: false });
  expect(histories.undo()).toBeNull();
  expect(histories.redo()).toBeNull();
}

/** A history holding the loaded state, first and second, undone once back to first. */
function historyUndoneOnce(): { histories: ChartHistories; first: ChartHistoryState } {
  const histories = new ChartHistories();
  const loaded = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const first = historyState([drawing('drawing-b')], SETTINGS_SHOWN);
  const second = historyState([drawing('drawing-c')], SETTINGS_SHOWN);
  histories.open(SCOPE, loaded);
  histories.record(first);
  histories.record(second);
  expect(histories.undo()).toEqual(first);
  return { histories, first };
}

/** A history opened on the loaded state, plus the action state a test records on top of it. */
function historyWithAction(): { histories: ChartHistories; loaded: ChartHistoryState; action: ChartHistoryState } {
  const histories = new ChartHistories();
  const loaded = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const action = historyState([drawing('drawing-b')], SETTINGS_SHOWN);
  histories.open(SCOPE, loaded);
  return { histories, loaded, action };
}

test('undo answers the state before the last action, redo the one after it, and steps() follows', () => {
  const histories = new ChartHistories();
  const loaded = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const action = historyState([drawing('drawing-b')], SETTINGS_HIDDEN);
  histories.open(SCOPE, loaded);
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: false });

  histories.record(action);
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: false });

  expect(histories.undo()).toEqual(loaded);
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: true });

  expect(histories.redo()).toEqual(action);
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: false });
});

test('nothing to undo or redo answers null', () => {
  const histories = new ChartHistories();
  histories.open(SCOPE, historyState([drawing('drawing-a')], SETTINGS_SHOWN));

  expectNothingToUndoOrRedo(histories);
});

test('a new action after an undo drops the redo steps', () => {
  const { histories, first } = historyUndoneOnce();
  const branch = historyState([drawing('drawing-d')], SETTINGS_HIDDEN);

  histories.record(branch);

  expect(histories.redo()).toBeNull();
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: false });
  expect(histories.undo()).toEqual(first);
});

test('recording a state equal to the present makes no step and tells no listener', () => {
  const { histories, loaded, action } = historyWithAction();
  let notifications = 0;
  histories.subscribe(() => {
    notifications += 1;
  });
  histories.record(action);
  expect(notifications).toBe(1);

  const stepsAfterAction = histories.steps();
  histories.record(structuredClone(action));

  expect(notifications).toBe(1);
  expect(histories.steps()).toBe(stepsAfterAction);
  expect(histories.undo()).toEqual(loaded);
});

test('an action that changed the drawings and the settings together is undone as one step', () => {
  const histories = new ChartHistories();
  const before = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const after = historyState([drawing('drawing-a'), drawing('drawing-b')], SETTINGS_HIDDEN);
  histories.open(SCOPE, before);
  histories.record(after);

  expect(histories.undo()).toEqual(before);
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: true });
  expect(histories.redo()).toEqual(after);
});

test('settle replaces the present without a step, so redo still answers the undone state', () => {
  const histories = new ChartHistories();
  const loaded = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const action = historyState([drawing('drawing-b')], SETTINGS_HIDDEN);
  const actual = historyState([drawing('drawing-a')], SETTINGS_HIDDEN);
  histories.open(SCOPE, loaded);
  histories.record(action);
  expect(histories.undo()).toEqual(loaded);

  const stepsAfterUndo = histories.steps();
  histories.settle(actual);
  expect(histories.steps()).toBe(stepsAfterUndo);

  expect(histories.redo()).toEqual(action);
  expect(histories.undo()).toEqual(actual);
});

test('every one of 500 recorded steps can be undone', () => {
  const histories = new ChartHistories();
  histories.open(SCOPE, stepState(0));
  for (let index = 1; index <= STEP_COUNT; index += 1) {
    histories.record(stepState(index));
  }
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: false });

  for (let index = STEP_COUNT; index > 0; index -= 1) {
    expect(histories.undo()).toEqual(stepState(index - 1));
  }
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: true });
  expect(histories.undo()).toBeNull();
});

test('each scope keeps its own steps: opening a scope again with its present state restores them', () => {
  const { histories, loaded, action } = historyWithAction();
  histories.record(action);

  histories.open(OTHER_SCOPE, historyState([drawing('drawing-c')], SETTINGS_SHOWN));
  expect(histories.steps()).toEqual({ canUndo: false, canRedo: false });
  expect(histories.undo()).toBeNull();

  histories.open(SCOPE, action);
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: false });
  expect(histories.undo()).toEqual(loaded);
});

test('opening a scope with another state than its history holds starts it again without steps', () => {
  const histories = new ChartHistories();
  const loaded = historyState([drawing('drawing-a')], SETTINGS_SHOWN);
  const action = historyState([drawing('drawing-b')], SETTINGS_SHOWN);
  const reloaded = historyState([drawing('drawing-c')], SETTINGS_HIDDEN);
  histories.open(SCOPE, loaded);
  histories.record(action);

  histories.open(SCOPE, reloaded);

  expectNothingToUndoOrRedo(histories);
  histories.record(historyState([drawing('drawing-d')], SETTINGS_SHOWN));
  expect(histories.undo()).toEqual(reloaded);
});

test('close() leaves nothing to undo or redo', () => {
  const { histories } = historyUndoneOnce();
  expect(histories.steps()).toEqual({ canUndo: true, canRedo: true });

  histories.close();

  expectNothingToUndoOrRedo(histories);
});

test('an unchanged drawing stays the same object in two recorded states of a deep-copied list', () => {
  const histories = new ChartHistories();
  const changedId = 'drawing-changed';
  const unchangedId = 'drawing-unchanged';
  const previous = historyState([drawing(unchangedId), drawing(changedId)], SETTINGS_SHOWN);
  histories.open(SCOPE, previous);

  const copied = structuredClone(previous);
  expect(drawingById(copied, unchangedId)).not.toBe(drawingById(previous, unchangedId));
  const nextDrawings = copied.drawings.map((entry) => {
    if (entry.id !== changedId) {
      return entry;
    }
    return { ...entry, visible: false };
  });
  histories.record({ ...copied, drawings: nextDrawings });

  const undone = requireHistoryState(histories.undo());
  const redone = requireHistoryState(histories.redo());

  expect(drawingById(redone, unchangedId)).toBe(drawingById(undone, unchangedId));
  expect(drawingById(redone, changedId)).not.toBe(drawingById(undone, changedId));
});
