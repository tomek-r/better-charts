import { test, expect } from '@playwright/test';
import { ChartToolSet } from '../src/features/chart/engine/tools/toolSet';
import { ChartDrawingCollection } from '../src/features/chart/engine/drawings/chartDrawingCollection';
import { Z_ORDER_STEP } from '../src/features/chart/engine/surface/pricePaneOrder';
import type {
  ChartDrawingPoint,
  ChartDrawingRecord,
  ChartDrawingSelection,
} from '../src/features/chart/engine/drawings/drawingRecord';
import {
  DEFAULT_TIMEFRAME_VISIBILITY,
  type DrawingTimeframeVisibility,
} from '../src/features/chart/engine/drawings/timeframeVisibility';
import type { ChartDrawingPointRule, ChartDrawingRules } from '../src/features/chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type {
  ChartDrawingPaintTarget,
  ChartDrawTarget,
  ChartPointerUpOutcome,
  ChartTool,
  ChartToolDefinition,
  ChartToolGeometry,
  ChartToolHost,
  ChartToolHostBase,
} from '../src/features/chart/engine/tools/toolContract';
import { ArrowTool } from '../src/features/tools/arrow/arrowTool';
import { DrawingMagnet } from '../src/features/chart/engine/tools/drawingMagnet';
import { DEFAULT_MAGNET_SETTINGS } from '../src/features/tools/magnet/magnetSettings';
import { FakeDrawingShape } from './helpers/fakeDrawingShape';

/**
 * Routing and lifecycle rules of the engine's tool set, with fake tools that log every call they
 * receive and keep their drawings in the engine's own drawing collection. The set is DOM-free, so no
 * browser is needed.
 */

/** One anchor point, which the fake tools keep unchanged: the set routes them, it never reads them. */
const ORIGIN_POINT: ChartDrawingPoint = { timeMs: 0, price: null };

/** The settings every fake tool's drawings carry; the set never resolves them, the collection does. */
const FAKE_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'int', id: 'period', title: 'Period', defaultValue: 20 },
];
const FAKE_POINTS: ChartDrawingPointRule = { min: 1, max: 4, anchor: 'time' };
const FAKE_DRAWING_RULES = { inputs: FAKE_INPUTS, points: FAKE_POINTS };

/** How often the set reported something worth saving. */
interface ChangeReports {
  drawingsChanged: number;
  newDrawingStarted: number;
}

type FakeDrawings = ChartDrawingCollection<FakeDrawingShape>;

interface Harness {
  tools: ChartToolSet;
  /** Every call the fake tools received, as `toolId:call`, in order. */
  log: string[];
  cursors: Array<string | undefined>;
  /** Every selection the set reported, in order; a null entry is a cleared selection. */
  selections: Array<ChartDrawingSelection | null>;
  /** Ids of the tools the set reported as started by a press, in order. */
  startedTools: string[];
  reports: ChangeReports;
  /** Ids of the tools that report a gesture in progress. */
  gesturing: Set<string>;
  /** Ids of the tools that hold a finished result, which their own pane paints. */
  holdingResult: Set<string>;
  /** Extra `draw` behavior per tool id, to prove draw isolation. */
  drawActions: Map<string, (context: CanvasRenderingContext2D) => void>;
  /** Each fake tool's drawings, keyed by tool id. */
  drawings: Map<string, FakeDrawings>;
  /** The timeframe the chart reports to the set; a test assigns it before the bars change. */
  barSeries: { timeframe: string };
}

/** The timeframe every harness starts on. */
const START_TIMEFRAME = 'M5';

/** The magnet every host carries: off, with no bar prices to snap to, which no case here asks for. */
function hostMagnet(): DrawingMagnet {
  const magnet = new DrawingMagnet({ magnetPrices: () => undefined }, { visiblePlotValuesAt: () => [] });
  magnet.configure(DEFAULT_MAGNET_SETTINGS);
  return magnet;
}

/** The price pane box every host here answers with, in pane CSS pixels. */
const HOST_PANE_BOX = { x: 0, y: 0, width: 600, height: 400 };

/**
 * The pane geometry every host here carries: the price pane's box, which the own-pane passes read, and no
 * scale or slot mapping, which no tool in this spec reads.
 */
function hostGeometry(): ChartToolGeometry {
  return {
    viewport: () => ({ chartRect: HOST_PANE_BOX }) as ChartDrawTarget['viewport'],
    timeToX: () => Number.NaN,
    priceToY: () => Number.NaN,
    yToPrice: () => Number.NaN,
    slotAt: () => null,
  };
}

/**
 * The parts of the owner's host the set reads here: the bar series and its timeframe, the pane geometry and
 * the magnet it requires.
 */
function hostOn(barSeries: { timeframe: string }): ChartToolHostBase {
  return { barSeries, geometry: hostGeometry(), magnet: hostMagnet() } as unknown as ChartToolHostBase;
}

/** The tool ids a harness builds tools for, the ones that place drawings and the ones that ask for a Shift press. */
interface ToolKinds {
  readonly toolIds?: readonly string[];
  readonly placementToolIds?: readonly string[];
  readonly shiftPressToolIds?: readonly string[];
  /** Decides when a fake tool's drawing has nothing to show yet; omitted leaves every drawing shown. */
  readonly isEmptyDrawing?: (settings: SettingValues) => boolean;
}

/** The selection one drawing is expected to report, with the flags the test watches. */
function selectionOf(toolId: string, drawingId: string, locked: boolean, visible: boolean): ChartDrawingSelection {
  return { toolId, drawingId, locked, visible };
}

/**
 * The target of one drawing's paint pass: the fakes read the context alone, so the viewport and the
 * bitmap stay empty here.
 */
function drawingTarget(context: CanvasRenderingContext2D): ChartDrawingPaintTarget {
  return { context, viewport: {} as ChartDrawTarget['viewport'], bitmap: {} as ChartDrawTarget['bitmap'] };
}

/** The target of one pane layer pass, which every drawing and every tool's `draw` receives. */
function paneTarget(context: CanvasRenderingContext2D): ChartDrawTarget {
  return { ...drawingTarget(context), layer: { surface: 'pane', depth: 'belowTradingOverlays' } };
}

/** One stored record of a fake tool, on the side of the bars the case is about. */
function storedRecord(drawing: { readonly id: string; readonly belowBars: boolean }): ChartDrawingRecord {
  return {
    ...drawing,
    toolId: 'a',
    locked: false,
    visible: true,
    timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
    settings: {},
    points: [ORIGIN_POINT],
  };
}

/** Every paint call the fakes received, in order, without the lifecycle calls around them. */
function paintLog({ log }: Harness): string[] {
  return log.filter((call) => call.includes(':draw'));
}

/** The id of the drawing a fake tool paints as selected, null when none of its drawings is. */
function selectedInTool(harness: Harness, toolId: string): string | null {
  return (
    harness.drawings
      .get(toolId)
      ?.entries()
      .find((entry) => entry.selected)?.id ?? null
  );
}

/** The settings the set reports one drawing is shown with, a settings dialog's preview included. */
function shownSettingsOf(harness: Harness, toolId: string, drawingId: string): SettingValues | undefined {
  return harness.tools.shownDrawingSettings().find((shown) => shown.toolId === toolId && shown.id === drawingId)
    ?.settings;
}

/** A tool set holding one drawing of tool 'a', stored at period 20, that a settings dialog previews at period 30. */
function toolSetPreviewingOneDrawing(): { harness: Harness; drawingId: string } {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.previewDrawingSettings('a', drawingId, { period: 30 });
  return { harness, drawingId };
}

function buildToolSet({
  toolIds = ['a', 'b', 'c'],
  placementToolIds = [],
  shiftPressToolIds = [],
  isEmptyDrawing,
}: ToolKinds = {}): Harness {
  const log: string[] = [];
  const cursors: Array<string | undefined> = [];
  const selections: Array<ChartDrawingSelection | null> = [];
  const startedTools: string[] = [];
  const reports: ChangeReports = { drawingsChanged: 0, newDrawingStarted: 0 };
  const gesturing = new Set<string>();
  const holdingResult = new Set<string>();
  const drawActions = new Map<string, (context: CanvasRenderingContext2D) => void>();
  const drawings = new Map<string, FakeDrawings>();
  const barSeries = { timeframe: START_TIMEFRAME };
  const rules: ChartDrawingRules = {
    ...FAKE_DRAWING_RULES,
    ...(isEmptyDrawing === undefined ? {} : { isEmptyDrawing }),
  };
  const definitions: ChartToolDefinition[] = toolIds.map((id) => {
    const shapes = new ChartDrawingCollection<FakeDrawingShape>(
      rules,
      { restore: (points) => new FakeDrawingShape(0, points) },
      () => undefined,
    );
    const placesDrawings = placementToolIds.includes(id);
    drawings.set(id, shapes);
    return {
      id,
      cursor: `cursor-${id}`,
      placesDrawings,
      ...(shiftPressToolIds.includes(id) ? { startsOnShiftPress: true } : {}),
      ...rules,
      toolClass: class implements ChartTool {
        private pressingAtX: number | null = null;

        constructor(private readonly host: ChartToolHost) {}

        readonly drawings = shapes;

        hasGesture = () => gesturing.has(id);
        holdsResult = () => holdingResult.has(id);
        pressStarting = () => log.push(`${id}:pressStarting`);
        cancelGesture = () => log.push(`${id}:cancelGesture`);
        activate = () => log.push(`${id}:activate`);
        deactivate = () => log.push(`${id}:deactivate`);
        pointerHover = (x: number, y: number) => log.push(`${id}:pointerHover(${x},${y})`);
        pointerLeave = () => log.push(`${id}:pointerLeave`);
        draw = ({ context }: ChartDrawTarget) => {
          log.push(`${id}:draw`);
          drawActions.get(id)?.(context);
        };
        drawDrawing = ({ context }: ChartDrawingPaintTarget, drawingId: string) => {
          log.push(`${id}:drawDrawing:${drawingId}`);
          drawActions.get(id)?.(context);
        };
        editNextText = (drawingId: string, textKey: string, step: 1 | -1) => {
          log.push(`${id}:editNextText(${drawingId},${textKey},${step})`);
        };
        reset = () => this.drawings.clear();

        pointerDown = (x: number, _y: number, purpose?: string) => {
          if (purpose === 'editExistingDrawing') {
            log.push(`${id}:editExistingDrawing`);
          }
          if (!placesDrawings) {
            return false;
          }
          this.pressingAtX = x;
          return true;
        };

        pointerUp = (outcome: ChartPointerUpOutcome) => {
          const x = this.pressingAtX;
          this.pressingAtX = null;
          if (x === null) {
            return false;
          }
          if (outcome === 'released') {
            this.host.drawingPlaced(this.drawings.add(new FakeDrawingShape(x, [ORIGIN_POINT])));
          }
          return true;
        };
      },
    };
  });
  const tools = new ChartToolSet(definitions, 'a', hostOn(barSeries), {
    cursorChanged: (cursor) => cursors.push(cursor),
    selectionChanged: (selection) => selections.push(selection),
    drawingsChanged: () => {
      reports.drawingsChanged += 1;
    },
    newDrawingStarted: () => {
      reports.newDrawingStarted += 1;
    },
    toolStarted: (id) => startedTools.push(id),
  });
  tools.activateDefaultTool();
  log.length = 0;
  cursors.length = 0;
  return {
    tools,
    log,
    cursors,
    selections,
    startedTools,
    reports,
    gesturing,
    holdingResult,
    drawActions,
    drawings,
    barSeries,
  };
}

/** Seeds one committed, unlocked drawing on a fake tool, hittable at pane x, and answers its id. */
function seedDrawing(harness: Harness, toolId: string, x: number, settings?: SettingValues): string {
  const shapes = harness.drawings.get(toolId);
  if (shapes === undefined) {
    throw new Error(`No fake tool "${toolId}"`);
  }
  const drawing = new FakeDrawingShape(x, [ORIGIN_POINT]);
  const drawingId = shapes.add(drawing, settings === undefined ? {} : { settings });
  // Reading the order heals it, as the next paint would, so a drawing seeded later sits on top.
  harness.tools.drawingStack();
  return drawingId;
}

/**
 * Seeds one drawing on tool "a" at pane x 5, presses it so it becomes the selection, and clears the
 * recorded selections and change reports so the test sees only what happens next. Answers its id.
 */
function seedSelectedDrawing(harness: Harness): string {
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.pointerDown(5, 1);
  harness.selections.length = 0;
  harness.reports.drawingsChanged = 0;
  harness.reports.newDrawingStarted = 0;
  return drawingId;
}

/** A harness with a selected drawing of tool "a" and one more drawing of tool "b" that is not selected. */
function harnessWithUnselectedDrawing(): { harness: Harness; selected: string; other: string } {
  const harness = buildToolSet();
  const selected = seedSelectedDrawing(harness);
  const other = seedDrawing(harness, 'b', 20);
  return { harness, selected, other };
}

/**
 * Asserts that the selected drawing is no longer selected and that the set reported the cleared selection and
 * the change to the drawings once each, as deleting or hiding the selected drawing does.
 */
function expectSelectionDropped(harness: Harness): void {
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(harness.selections).toEqual([null]);
  expect(harness.reports.drawingsChanged).toBe(1);
}

test('selecting a tool cancels every gesture in progress before the switch', () => {
  const { tools, log, gesturing } = buildToolSet();
  gesturing.add('b');
  tools.selectTool('c');
  expect(log).toEqual(['b:cancelGesture', 'a:pointerLeave', 'a:deactivate', 'c:activate']);
});

test('selecting the active tool again with no gesture does nothing', () => {
  const { tools, log, cursors } = buildToolSet();
  tools.selectTool('a');
  expect(log).toEqual([]);
  expect(cursors).toEqual([]);
});

test('selecting the active tool again while it has a gesture cancels it and re-activates the tool', () => {
  const { tools, log, gesturing } = buildToolSet();
  gesturing.add('a');
  tools.selectTool('a');
  expect(log).toEqual(['a:cancelGesture', 'a:pointerLeave', 'a:deactivate', 'a:activate']);
});

test('a switch runs pointerLeave, deactivate, activate, then replays the resting pointer to the new tool', () => {
  const { tools, log, cursors } = buildToolSet();
  tools.pointerHover(3, 4);
  log.length = 0;
  tools.selectTool('b');
  expect(log).toEqual(['a:pointerLeave', 'a:deactivate', 'b:activate', 'b:pointerHover(3,4)']);
  expect(cursors).toEqual(['cursor-b']);
});

test('a switch does not replay a pointer that already left the pane', () => {
  const { tools, log } = buildToolSet();
  tools.pointerHover(3, 4);
  tools.pointerLeave();
  log.length = 0;
  tools.selectTool('b');
  expect(log).toEqual(['a:pointerLeave', 'a:deactivate', 'b:activate']);
});

test('returning to the default tool leaves gestures running', () => {
  const { tools, log, gesturing } = buildToolSet();
  tools.selectTool('b');
  gesturing.add('b');
  log.length = 0;
  tools.returnToDefaultTool();
  expect(log).toEqual(['b:pointerLeave', 'b:deactivate', 'a:activate']);
});

test('selecting an unknown tool is rejected', () => {
  const { tools } = buildToolSet();
  expect(() => tools.selectTool('missing')).toThrow('Unknown chart tool "missing"');
});

test('a press picks the drawing the order paints last under the pointer', () => {
  const harness = buildToolSet();
  seedDrawing(harness, 'a', 10);
  const topmost = seedDrawing(harness, 'c', 10);
  harness.tools.pointerDown(10, 5);
  const selection = { toolId: 'c', drawingId: topmost, locked: false, visible: true };
  expect(harness.tools.selectedDrawing()).toEqual(selection);
  expect(harness.selections).toEqual([selection]);
  expect(selectedInTool(harness, 'c')).toBe(topmost);
});

test('a press that hits no drawing clears the selection and unhighlights the old one', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'b', 5);
  harness.tools.pointerDown(5, 1);
  harness.tools.pointerDown(50, 1);
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(selectedInTool(harness, 'b')).toBeNull();
  expect(harness.selections).toEqual([{ toolId: 'b', drawingId, locked: false, visible: true }, null]);
});

test('a press with a placement tool active leaves the selection alone', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['b'] });
  seedDrawing(harness, 'a', 10);
  harness.tools.selectTool('b');
  harness.tools.pointerDown(20, 0);
  harness.tools.pointerUp('released');
  const placed = harness.tools.selectedDrawing();
  expect(placed).toMatchObject({ toolId: 'b', locked: false, visible: true });
  harness.tools.pointerDown(10, 0);
  expect(harness.tools.selectedDrawing()).toEqual(placed);
});

test('selecting a placement tool clears the selection', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['b'] });
  seedDrawing(harness, 'a', 10);
  harness.tools.pointerDown(10, 0);
  expect(harness.tools.selectedDrawing()).not.toBeNull();
  harness.tools.selectTool('b');
  expect(harness.tools.selectedDrawing()).toBeNull();
});

test('a newly placed drawing becomes selected and the change is reported once', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['b'] });
  harness.tools.selectTool('b');
  harness.selections.length = 0;
  harness.reports.drawingsChanged = 0;
  harness.tools.pointerDown(20, 0);
  harness.tools.pointerUp('released');
  expect(harness.tools.selectedDrawing()).toEqual({
    toolId: 'b',
    drawingId: expect.any(String),
    locked: false,
    visible: true,
  });
  expect(harness.selections).toHaveLength(1);
  expect(harness.reports.drawingsChanged).toBe(1);
});

test('deleting a locked drawing of another tool by id keeps the selection and reports the change once', () => {
  const { harness, selected, other } = harnessWithUnselectedDrawing();
  harness.tools.setDrawingLocked('b', other, true);
  harness.reports.drawingsChanged = 0;

  expect(harness.tools.deleteDrawing('b', other)).toBe(true);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', selected, false, true));
  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.drawings.get('b')?.exportRecords()).toEqual([]);
});

test('deleting the selected drawing by id drops the selection', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);

  expect(harness.tools.deleteDrawing('a', drawingId)).toBe(true);

  expectSelectionDropped(harness);
});

test('deleting an unknown drawing or an unknown tool reports false and reports nothing', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);

  expect(harness.tools.deleteDrawing('a', 'missing')).toBe(false);
  expect(harness.tools.deleteDrawing('missing', drawingId)).toBe(false);

  expect(harness.reports.drawingsChanged).toBe(0);
  expect(
    harness.drawings
      .get('a')
      ?.exportRecords()
      .map(({ id }) => id),
  ).toEqual([drawingId]);
});

test('a text edit request reaches the tool of that id alone, with its arguments', () => {
  const { tools, log } = buildToolSet();

  tools.editNextText('b', 'line-1', 'text-2', 1);
  tools.editNextText('c', 'line-2', 'text-1', -1);
  tools.editNextText('missing', 'line-1', 'text-2', 1);

  expect(log).toEqual(['b:editNextText(line-1,text-2,1)', 'c:editNextText(line-2,text-1,-1)']);
});

/** The period that leaves a fake tool's drawing with nothing to show yet, as a drawing with no text has. */
const EMPTY_PERIOD = 1;
/** The period that gives a fake tool's drawing something to show. */
const SHOWN_PERIOD = 20;

/** Whether a fake tool's drawing settings leave it with nothing to show yet. */
function isEmptyPeriod(settings: SettingValues): boolean {
  return settings.period === EMPTY_PERIOD;
}

/** A fake tool holding one empty draft and one drawing with text, neither selected, with nothing reported yet. */
function harnessWithDraftAndShown(): { harness: Harness; draft: string; kept: string } {
  const harness = buildToolSet({ toolIds: ['a'], isEmptyDrawing: isEmptyPeriod });
  const draft = seedDrawing(harness, 'a', 5, { period: EMPTY_PERIOD });
  const kept = seedDrawing(harness, 'a', 20);
  harness.reports.drawingsChanged = 0;
  return { harness, draft, kept };
}

/**
 * Asserts that dropping the empty draft leaves tool "a" with the drawing with text alone, reported once.
 */
function expectEmptyDraftDropped(harness: Harness, kept: string): void {
  expect(harness.drawings.get('a')?.drawingIds()).toEqual([kept]);
  expect(harness.reports.drawingsChanged).toBe(1);
}

test('an empty drawing is not exported and is exported once it has text', () => {
  const harness = buildToolSet({ toolIds: ['a'], isEmptyDrawing: isEmptyPeriod });
  const draft = seedDrawing(harness, 'a', 5, { period: EMPTY_PERIOD });

  expect(harness.tools.exportDrawings()).toEqual([]);
  expect(shownSettingsOf(harness, 'a', draft)).toEqual({ period: EMPTY_PERIOD });

  harness.tools.setDrawingSettings('a', draft, { period: SHOWN_PERIOD });

  expect(harness.tools.exportDrawings().map(({ id }) => id)).toEqual([draft]);
});

test('selecting another drawing removes an empty one and keeps one with text', () => {
  const { harness, draft, kept } = harnessWithDraftAndShown();
  harness.tools.selectDrawing('a', kept);

  harness.tools.selectDrawing('a', draft);
  expect(harness.drawings.get('a')?.drawingIds()).toEqual([draft, kept]);

  harness.tools.selectDrawing('a', kept);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', kept, false, true));
  expectEmptyDraftDropped(harness, kept);
});

test('clearing the selection removes an empty one and keeps one with text', () => {
  const { harness, draft, kept } = harnessWithDraftAndShown();
  harness.tools.selectDrawing('a', draft);

  harness.tools.clearSelection();

  expect(harness.tools.selectedDrawing()).toBeNull();
  expectEmptyDraftDropped(harness, kept);
});

test('dropping an empty drawing removes it and keeps one with text', () => {
  const { harness, draft, kept } = harnessWithDraftAndShown();

  expect(harness.tools.dropDrawingIfEmpty('a', kept)).toBe(false);
  expect(harness.tools.dropDrawingIfEmpty('a', 'missing')).toBe(false);
  expect(harness.tools.dropDrawingIfEmpty('a', draft)).toBe(true);

  expectEmptyDraftDropped(harness, kept);
});

test('deleting the selected empty drawing removes it once and reports the change once', () => {
  const { harness, draft, kept } = harnessWithDraftAndShown();
  harness.tools.selectDrawing('a', draft);

  expect(harness.tools.deleteDrawing('a', draft)).toBe(true);

  expect(harness.tools.selectedDrawing()).toBeNull();
  expectEmptyDraftDropped(harness, kept);
});

test('selecting a drawing of another tool by id selects and highlights it', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'b', 20);

  harness.tools.selectDrawing('b', drawingId);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('b', drawingId, false, true));
  expect(harness.selections).toEqual([selectionOf('b', drawingId, false, true)]);
  expect(selectedInTool(harness, 'b')).toBe(drawingId);
});

test('a hidden drawing can be selected by id and reports itself as hidden', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setDrawingVisible('a', drawingId, false);
  harness.selections.length = 0;

  harness.tools.selectDrawing('a', drawingId);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, false));
  expect(harness.selections).toEqual([selectionOf('a', drawingId, false, false)]);
});

test('selecting an unknown drawing or an unknown tool changes nothing', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);

  harness.tools.selectDrawing('a', 'missing');
  harness.tools.selectDrawing('missing', drawingId);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(harness.selections).toEqual([]);
  expect(selectedInTool(harness, 'a')).toBe(drawingId);
});

test('locking the selected drawing by id updates the selection and reports the change once', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);

  harness.tools.setDrawingLocked('a', drawingId, true);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, true, true));
  expect(harness.selections).toEqual([selectionOf('a', drawingId, true, true)]);
  expect(harness.reports.drawingsChanged).toBe(1);
});

test('locking a drawing that is not selected leaves the selection as it was', () => {
  const { harness, selected, other } = harnessWithUnselectedDrawing();

  harness.tools.setDrawingLocked('b', other, true);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', selected, false, true));
  expect(harness.selections).toEqual([]);
  expect(harness.drawings.get('b')?.exportRecords()[0]?.locked).toBe(true);
});

test('locking or showing through an unknown tool or drawing changes nothing', () => {
  const harness = buildToolSet();

  harness.tools.setDrawingLocked('missing', 'missing', true);
  harness.tools.setDrawingLocked('a', 'missing', true);
  harness.tools.setDrawingVisible('missing', 'missing', true);

  expect(harness.reports.drawingsChanged).toBe(0);
});

test('a locked set still selects a drawing on a press', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setAllLocked(true);
  harness.log.length = 0;

  const pressHandled = harness.tools.pointerDown(5, 1);

  expect(pressHandled).toBe(false);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(harness.log).toEqual([]);
});

test('a locked set offers no edit of a selected drawing and offers it again when unlocked', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);
  harness.tools.setAllLocked(true);
  harness.log.length = 0;

  harness.tools.pointerDown(5, 1);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(harness.log).toEqual([]);

  harness.tools.setAllLocked(false);
  harness.tools.pointerDown(5, 1);

  expect(harness.log).toEqual(['b:editExistingDrawing', 'c:editExistingDrawing']);
});

test('switching the drawings lock on during a drag cancels it', () => {
  const harness = buildToolSet();
  harness.gesturing.add('a');

  harness.tools.setAllLocked(true);

  expect(harness.log).toEqual(['a:cancelGesture']);
});

/** The states in which the tool set ignores pointer edits: the chart-wide lock, and every drawing hidden. */
interface EditsIgnoredCase {
  readonly name: string;
  readonly ignoreEdits: (tools: ChartToolSet) => void;
}

const EDITS_IGNORED_CASES: readonly EditsIgnoredCase[] = [
  { name: 'a locked set', ignoreEdits: (tools) => tools.setAllLocked(true) },
  { name: 'a set with every drawing hidden', ignoreEdits: (tools) => tools.setAllHidden(true) },
];

/** A tool set of "a" and "b" with the placement tool "b" active and its new-drawing reports cleared. */
function harnessPlacingDrawing(): Harness {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['b'] });
  harness.tools.selectTool('b');
  harness.reports.newDrawingStarted = 0;
  return harness;
}

/** One press and release at pane x 20, which places a drawing with the active placement tool. */
function placeDrawing(harness: Harness): void {
  harness.tools.pointerDown(20, 0);
  harness.tools.pointerUp('released');
}

/**
 * A press that starts a drawing while edits are ignored still places it, and the set reports the new drawing
 * once, so its owner can release the lock or show the drawings again.
 */
for (const ignored of EDITS_IGNORED_CASES) {
  test(`${ignored.name} starts a new drawing and reports the new drawing once`, () => {
    const harness = harnessPlacingDrawing();
    ignored.ignoreEdits(harness.tools);

    placeDrawing(harness);

    expect(harness.reports.newDrawingStarted).toBe(1);
    expect(harness.tools.exportDrawings()).toHaveLength(1);
  });
}

test('a new drawing started while unlocked reports no lock release', () => {
  const harness = harnessPlacingDrawing();

  placeDrawing(harness);

  expect(harness.reports.newDrawingStarted).toBe(0);
  expect(harness.tools.exportDrawings()).toHaveLength(1);
});

test('hiding every drawing cancels a gesture in progress', () => {
  const harness = buildToolSet();
  harness.gesturing.add('a');

  harness.tools.setAllHidden(true);

  expect(harness.log).toEqual(['a:cancelGesture']);
});

test('a press on a drawing while every drawing is hidden selects nothing and offers no edit', () => {
  const harness = buildToolSet();
  seedDrawing(harness, 'a', 5);
  harness.tools.setAllHidden(true);

  const pressHandled = harness.tools.pointerDown(5, 1);

  expect(pressHandled).toBe(false);
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(harness.log).toEqual([]);
});

test('showing every drawing again lets the same press select it', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setAllHidden(true);
  harness.tools.pointerDown(5, 1);
  harness.tools.setAllHidden(false);

  harness.tools.pointerDown(5, 1);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
});

test('hiding the selected drawing clears the selection and reports the change once', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);

  harness.tools.setDrawingVisible('a', drawingId, false);

  expectSelectionDropped(harness);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.visible).toBe(false);
});

test('a hidden drawing is skipped by the hit test, so the drawing below it is picked', () => {
  const harness = buildToolSet();
  const below = seedDrawing(harness, 'a', 5);
  const hidden = seedDrawing(harness, 'a', 5);

  harness.tools.setDrawingVisible('a', hidden, false);
  harness.tools.pointerDown(5, 1);

  expect(harness.tools.selectedDrawing()).toEqual({ toolId: 'a', drawingId: below, locked: false, visible: true });
});

test('hiding a drawing that is not selected keeps the selection', () => {
  const harness = buildToolSet();
  const selected = seedDrawing(harness, 'a', 5);
  const other = seedDrawing(harness, 'b', 20);
  harness.tools.pointerDown(5, 1);

  harness.tools.setDrawingVisible('b', other, false);

  expect(harness.tools.selectedDrawing()).toEqual({
    toolId: 'a',
    drawingId: selected,
    locked: false,
    visible: true,
  });
});

test('showing the selected hidden drawing updates the selection to visible', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setDrawingVisible('a', drawingId, false);
  harness.tools.selectDrawing('a', drawingId);
  harness.selections.length = 0;
  harness.reports.drawingsChanged = 0;

  harness.tools.setDrawingVisible('a', drawingId, true);

  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(harness.selections).toEqual([selectionOf('a', drawingId, false, true)]);
  expect(harness.reports.drawingsChanged).toBe(1);
});

test('new settings on a drawing are reported only when the tool accepts them', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setDrawingSettings('a', drawingId, { period: 30 });
  expect(harness.reports.drawingsChanged).toBe(1);
  harness.tools.setDrawingSettings('a', 'missing', { period: 50 });
  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.settings).toEqual({ period: 30 });
});

test('previewed settings reach the drawing without reporting a change, so nothing is saved', () => {
  const { harness, drawingId } = toolSetPreviewingOneDrawing();

  expect(harness.reports.drawingsChanged).toBe(0);
  expect(shownSettingsOf(harness, 'a', drawingId)).toEqual({ period: 30 });
  expect(harness.drawings.get('a')?.exportRecords()[0]?.settings).toEqual({ period: 20 });
});

test('a preview survives a saved change to the same drawing, which exports the stored settings', () => {
  const { harness, drawingId } = toolSetPreviewingOneDrawing();

  harness.tools.setDrawingLocked('a', drawingId, true);

  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.settings).toEqual({ period: 20 });
  expect(shownSettingsOf(harness, 'a', drawingId)).toEqual({ period: 30 });
});

test('a saved change to another drawing of the tool exports the stored settings, not the preview', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  const previewed = seedDrawing(harness, 'a', 5);
  const other = seedDrawing(harness, 'a', 20);
  harness.tools.previewDrawingSettings('a', previewed, { period: 30 });

  harness.tools.setDrawingSettings('a', other, { period: 40 });

  expect(harness.reports.drawingsChanged).toBe(1);
  expect(
    harness.drawings
      .get('a')
      ?.exportRecords()
      .map(({ settings }) => settings),
  ).toEqual([{ period: 20 }, { period: 40 }]);
  expect(shownSettingsOf(harness, 'a', previewed)).toEqual({ period: 30 });
});

test('ending a settings preview shows the stored settings again and reports no change', () => {
  const { harness, drawingId } = toolSetPreviewingOneDrawing();

  harness.tools.endDrawingSettingsPreview('a', drawingId);

  expect(shownSettingsOf(harness, 'a', drawingId)).toEqual({ period: 20 });
  expect(harness.reports.drawingsChanged).toBe(0);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.settings).toEqual({ period: 20 });
});

test('ending a preview the drawing does not hold, or of an unknown drawing, changes nothing', () => {
  const { harness, drawingId } = toolSetPreviewingOneDrawing();
  harness.tools.endDrawingSettingsPreview('a', drawingId);

  harness.tools.endDrawingSettingsPreview('a', drawingId);
  harness.tools.endDrawingSettingsPreview('a', 'missing');

  expect(harness.reports.drawingsChanged).toBe(0);
  expect(shownSettingsOf(harness, 'a', drawingId)).toEqual({ period: 20 });
});

test('settings saved after a preview are stored and replace the preview', () => {
  const harness = buildToolSet();
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.previewDrawingSettings('a', drawingId, { period: 30 });

  harness.tools.setDrawingSettings('a', drawingId, { period: 45 });

  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.settings).toEqual({ period: 45 });
  expect(shownSettingsOf(harness, 'a', drawingId)).toEqual({ period: 45 });
});

test('new anchors on the selected drawing are reported once and keep it selected', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);
  const movedPoints = [{ timeMs: 5, price: null }];

  expect(harness.tools.setDrawingPoints('a', drawingId, movedPoints)).toBe(true);

  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.points).toEqual(movedPoints);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(selectedInTool(harness, 'a')).toBe(drawingId);
});

test('anchors the tool refuses, or for an unknown drawing or tool, report nothing', () => {
  const harness = buildToolSet();
  const drawingId = seedSelectedDrawing(harness);

  expect(harness.tools.setDrawingPoints('a', drawingId, [])).toBe(false);
  expect(harness.tools.setDrawingPoints('a', 'missing', [ORIGIN_POINT])).toBe(false);
  expect(harness.tools.setDrawingPoints('missing', drawingId, [ORIGIN_POINT])).toBe(false);

  expect(harness.reports.drawingsChanged).toBe(0);
  expect(harness.drawings.get('a')?.exportRecords()[0]?.points).toEqual([ORIGIN_POINT]);
});

test('exported drawings are stamped with their tool, bottom of the order first', () => {
  const harness = buildToolSet({ toolIds: ['b', 'a'] });
  const first = seedDrawing(harness, 'b', 1);
  const second = seedDrawing(harness, 'a', 2);
  const stamped = harness.tools.exportDrawings().map(({ toolId, id }) => `${toolId}:${id}`);
  expect(stamped).toEqual([`b:${first}`, `a:${second}`]);
});

test('importing hands each tool only its own records, drops unknown tools and reports nothing', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  seedDrawing(harness, 'a', 5);
  harness.tools.pointerDown(5, 1);
  harness.selections.length = 0;
  harness.reports.drawingsChanged = 0;
  const records: ChartDrawingRecord[] = [
    { ...storedRecord({ id: 'a-1', belowBars: false }), toolId: 'a' },
    {
      ...storedRecord({ id: 'b-1', belowBars: false }),
      toolId: 'b',
      locked: true,
      visible: false,
      settings: { period: 20 },
    },
    { ...storedRecord({ id: 'c-1', belowBars: false }), toolId: 'c' },
  ];
  harness.tools.replaceDrawings(records);
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(harness.selections).toEqual([null]);
  expect(
    harness.drawings
      .get('a')
      ?.exportRecords()
      .map(({ id }) => id),
  ).toEqual(['a-1']);
  expect(
    harness.drawings
      .get('b')
      ?.exportRecords()
      .map(({ id }) => id),
  ).toEqual(['b-1']);
  expect(harness.reports.drawingsChanged).toBe(0);
});

test('an imported record keeps its id, flags and settings', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  const record: ChartDrawingRecord = {
    ...storedRecord({ id: 'a-1', belowBars: false }),
    locked: true,
    visible: false,
    settings: { period: 55 },
  };

  harness.tools.replaceDrawings([record]);

  // A record stored before heights existed leaves with the legacy height of its place: first over the bars.
  expect(harness.tools.exportDrawings()).toEqual([{ ...record, zOrder: Z_ORDER_STEP }]);
});

test('the drawings of every tool paint in one run, bottom to top', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  const below = seedDrawing(harness, 'b', 10);
  const above = seedDrawing(harness, 'a', 20);
  harness.log.length = 0;

  const refs = harness.tools.drawingZOrders().map(({ ref }) => ref);
  harness.tools.paintDrawingRefs(drawingTarget(createStateContext()), refs);

  // The drawing of "b" paints first although "a" is registered first: the height order decides.
  expect(paintLog(harness)).toEqual([`b:drawDrawing:${below}`, `a:drawDrawing:${above}`]);
});

test("a pane pass paints each tool's own content and none of the drawings", () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  seedDrawing(harness, 'b', 10);
  seedDrawing(harness, 'a', 20);
  harness.log.length = 0;

  harness.tools.draw(paneTarget(createStateContext()));

  expect(paintLog(harness)).toEqual(['a:draw', 'b:draw']);
});

test('the drawings come back bottom first, each with the side of the bars its height names', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  harness.tools.replaceDrawings([
    storedRecord({ id: 'under', belowBars: true }),
    storedRecord({ id: 'over', belowBars: false }),
  ]);

  expect(harness.tools.drawingZOrders()).toEqual([
    { ref: { toolId: 'a', drawingId: 'under' }, zOrder: -1024 },
    { ref: { toolId: 'a', drawingId: 'over' }, zOrder: 1024 },
  ]);
});

test('a hidden drawing keeps its place in the order and paints nothing', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  const drawingId = seedDrawing(harness, 'a', 10);
  harness.tools.setDrawingVisible('a', drawingId, false);
  harness.log.length = 0;

  harness.tools.paintDrawingRefs(drawingTarget(createStateContext()), [{ toolId: 'a', drawingId }]);

  expect(paintLog(harness)).toEqual([]);
  expect(harness.tools.drawingZOrders()).toHaveLength(1);
});

/** Minutes 1 to 3 only: the harness starts on M5, which this setting hides, and M1 shows. */
const SHOWN_ON_SHORT_MINUTES_ONLY: DrawingTimeframeVisibility = {
  ...DEFAULT_TIMEFRAME_VISIBILITY,
  minutes: { shown: true, from: 1, to: 3 },
};

/**
 * A harness of tool "a" holding one drawing with the short-minutes visibility, which the timeframe the harness
 * starts on hides.
 */
function harnessWithTimeframeVisibility(): { harness: Harness; drawingId: string } {
  const harness = buildToolSet({ toolIds: ['a'] });
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.tools.setDrawingTimeframeVisibility('a', drawingId, SHOWN_ON_SHORT_MINUTES_ONLY);
  return { harness, drawingId };
}

test('a drawing the current timeframe hides is not painted and is not hit', () => {
  const { harness, drawingId } = harnessWithTimeframeVisibility();
  harness.log.length = 0;

  harness.tools.paintDrawingRefs(drawingTarget(createStateContext()), [{ toolId: 'a', drawingId }]);
  harness.tools.draw(paneTarget(createStateContext()));
  harness.tools.pointerDown(5, 1);

  expect(paintLog(harness)).toEqual(['a:draw']);
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(harness.drawings.get('a')?.isVisible(drawingId)).toBe(true);
});

test('a drawing is painted and hit again on a timeframe its setting shows', () => {
  const { harness, drawingId } = harnessWithTimeframeVisibility();
  harness.barSeries.timeframe = 'M1';
  harness.log.length = 0;

  harness.tools.paintDrawingRefs(drawingTarget(createStateContext()), [{ toolId: 'a', drawingId }]);
  harness.tools.pointerDown(5, 1);

  expect(paintLog(harness)).toEqual([`a:drawDrawing:${drawingId}`]);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
});

test('the selection drops when a timeframe switch hides the selected drawing, not on a live bar', () => {
  const { harness, drawingId } = harnessWithTimeframeVisibility();
  harness.barSeries.timeframe = 'M1';
  harness.tools.pointerDown(5, 1);
  harness.tools.barsChanged();
  expect(harness.tools.selectedDrawing()?.drawingId).toBe(drawingId);

  harness.barSeries.timeframe = START_TIMEFRAME;
  harness.tools.barsChanged();

  expect(harness.tools.selectedDrawing()).toBeNull();
});

test('the object tree can select a drawing the timeframe hides, and live bars keep it selected', () => {
  const { harness, drawingId } = harnessWithTimeframeVisibility();

  harness.tools.selectDrawing('a', drawingId);
  harness.tools.barsChanged();

  expect(harness.tools.selectedDrawing()?.drawingId).toBe(drawingId);
});

test('setting the timeframe visibility reports one change, exports with the drawing and ignores unknown ones', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  const drawingId = seedDrawing(harness, 'a', 5);
  harness.reports.drawingsChanged = 0;

  harness.tools.setDrawingTimeframeVisibility('a', drawingId, SHOWN_ON_SHORT_MINUTES_ONLY);
  harness.tools.setDrawingTimeframeVisibility('a', 'missing', SHOWN_ON_SHORT_MINUTES_ONLY);
  harness.tools.setDrawingTimeframeVisibility('missing', drawingId, SHOWN_ON_SHORT_MINUTES_ONLY);

  expect(harness.reports.drawingsChanged).toBe(1);
  expect(harness.tools.exportDrawings().map(({ timeframeVisibility }) => timeframeVisibility)).toEqual([
    SHOWN_ON_SHORT_MINUTES_ONLY,
  ]);
});

test('the timeframe visibility survives an import and is forgotten with its drawing', () => {
  const harness = buildToolSet({ toolIds: ['a'] });
  const record = {
    ...storedRecord({ id: 'a-1', belowBars: false }),
    settings: { period: 20 },
    timeframeVisibility: SHOWN_ON_SHORT_MINUTES_ONLY,
  };

  harness.tools.replaceDrawings([record]);
  expect(harness.tools.exportDrawings()).toEqual([{ ...record, zOrder: Z_ORDER_STEP }]);

  harness.tools.deleteDrawing('a', 'a-1');
  harness.tools.replaceDrawings([storedRecord({ id: 'a-1', belowBars: false })]);
  expect(harness.tools.exportDrawings()[0].timeframeVisibility).toEqual(DEFAULT_TIMEFRAME_VISIBILITY);
});

test('a press picks the topmost drawing of the one order, across tools and below-bars drawings', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  const lower = seedDrawing(harness, 'a', 5);
  const upper = seedDrawing(harness, 'b', 5);

  harness.tools.pointerDown(5, 1);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('b', upper, false, true));

  // A height under the bars drops the second tool's drawing beneath the first one's, so the press follows the
  // chart's one order, not the registry's tool order.
  harness.tools.setDrawingZOrders([
    { ref: { toolId: 'a', drawingId: lower }, zOrder: 1 },
    { ref: { toolId: 'b', drawingId: upper }, zOrder: -1 },
  ]);
  harness.tools.pointerDown(5, 1);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', lower, false, true));
});

test('an export stamps the side of the bars from the height and keeps the order bottom first', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  const below = seedDrawing(harness, 'b', 10);
  const above = seedDrawing(harness, 'a', 20);
  harness.tools.setDrawingZOrders([
    { ref: { toolId: 'b', drawingId: below }, zOrder: -1 },
    { ref: { toolId: 'a', drawingId: above }, zOrder: 1 },
  ]);

  expect(harness.tools.exportDrawings().map(({ id, belowBars }) => `${id}:${belowBars}`)).toEqual([
    `${below}:true`,
    `${above}:false`,
  ]);
});

test('an import rebuilds the order from the below-bars flag and the record order', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'] });
  harness.tools.replaceDrawings([
    storedRecord({ id: 'over-1', belowBars: false }),
    storedRecord({ id: 'under-1', belowBars: true }),
    storedRecord({ id: 'over-2', belowBars: false }),
    storedRecord({ id: 'under-2', belowBars: true }),
  ]);

  expect(harness.tools.exportDrawings().map(({ id, belowBars }) => `${id}:${belowBars}`)).toEqual([
    'under-1:true',
    'under-2:true',
    'over-1:false',
    'over-2:false',
  ]);
});

test('a newly placed drawing lands on top of the order', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['b'] });
  const existing = seedDrawing(harness, 'a', 10);
  harness.tools.selectTool('b');
  harness.tools.pointerDown(20, 0);
  harness.tools.pointerUp('released');
  const placed = harness.tools.selectedDrawing()?.drawingId;

  expect(harness.tools.exportDrawings().map(({ id }) => id)).toEqual([existing, placed]);
});

test('resetting every tool empties the order down to the bars marker', () => {
  const harness = buildToolSet();
  seedDrawing(harness, 'a', 5);
  seedDrawing(harness, 'b', 6);

  harness.tools.resetTools('symbol');

  expect(harness.tools.drawingStack()).toEqual([{ kind: 'bars' }]);
  expect(harness.tools.exportDrawings()).toEqual([]);
});

test('a tool that places no drawings answers as if it had none', () => {
  const tools = new ChartToolSet(
    [{ id: 'pointer', placesDrawings: false, toolClass: ArrowTool }],
    'pointer',
    hostOn({ timeframe: START_TIMEFRAME }),
    {
      cursorChanged: () => undefined,
      selectionChanged: () => undefined,
      drawingsChanged: () => undefined,
    },
  );
  tools.activateDefaultTool();

  expect(tools.exportDrawings()).toEqual([]);
  expect(tools.deleteDrawing('pointer', 'missing')).toBe(false);
  expect(tools.pointerDown(1, 1)).toBe(false);
  tools.setDrawingVisible('pointer', 'missing', false);
  tools.setDrawingSettings('pointer', 'missing', { period: 1 });
  tools.replaceDrawings([{ ...storedRecord({ id: 'a-1', belowBars: false }), toolId: 'pointer' }]);
  expect(tools.exportDrawings()).toEqual([]);
});

test('resetting every tool clears the selection', () => {
  const harness = buildToolSet();
  seedDrawing(harness, 'a', 5);
  harness.tools.pointerDown(5, 1);
  harness.tools.resetTools('symbol');
  expect(harness.tools.selectedDrawing()).toBeNull();
});

/** A context that tracks only what the isolation tests look at: line width and the save stack. */
function createStateContext() {
  const saved: number[] = [];
  const context = {
    lineWidth: 1,
    save: () => saved.push(context.lineWidth),
    restore: () => {
      context.lineWidth = saved.pop() ?? context.lineWidth;
    },
  };
  return context as unknown as CanvasRenderingContext2D;
}

test('a tool that changes canvas state does not leak it into the next tool', () => {
  const { tools, drawActions } = buildToolSet();
  const context = createStateContext();
  const seenByNextTool: number[] = [];
  drawActions.set('a', (ctx) => {
    ctx.lineWidth = 9;
  });
  drawActions.set('b', (ctx) => seenByNextTool.push(ctx.lineWidth));
  tools.draw(paneTarget(context));
  expect(seenByNextTool).toEqual([1]);
  expect(context.lineWidth).toBe(1);
});

test('canvas state is restored even when a tool throws while drawing', () => {
  const { tools, drawActions } = buildToolSet();
  const context = createStateContext();
  drawActions.set('a', (ctx) => {
    ctx.lineWidth = 9;
    throw new Error('draw failed');
  });
  expect(() => tools.draw(paneTarget(context))).toThrow('draw failed');
  expect(context.lineWidth).toBe(1);
});

/** A Shift press by the primary button, which starts the tool that declares `startsOnShiftPress`. */
const SHIFT_PRESS = { shiftHeld: true, primaryButton: true, onOrderOverlay: false };

/** A press by the primary button without Shift, which starts no tool. */
const PLAIN_PRESS = { shiftHeld: false, primaryButton: true, onOrderOverlay: false };

/** A Shift press by a secondary button, which starts no tool. */
const SECONDARY_SHIFT_PRESS = { shiftHeld: true, primaryButton: false, onOrderOverlay: false };

/** A Shift press on a staged order or a trading overlay: the drag moves its levels, so no tool starts. */
const ORDER_OVERLAY_PRESS = { shiftHeld: true, primaryButton: true, onOrderOverlay: true };

/** The id of the tool declaring `startsOnShiftPress` in the harnesses below; the default tool is 'a'. */
const SHIFT_TOOL_ID = 'c';

/** The id of the indicator pane the tools that own their presses paint on. */
const INDICATOR_PANE_ID = 'indicator-1';

/** Presses that never start the tool asking for Shift, named by what keeps it off. */
const PRESSES_WITHOUT_SHIFT_START = [
  { name: 'without Shift', press: PLAIN_PRESS },
  { name: 'with a secondary button', press: SECONDARY_SHIFT_PRESS },
  { name: 'on an order overlay', press: ORDER_OVERLAY_PRESS },
];

/** A harness of 'a', 'b' and 'c' where 'c' asks for a Shift press; the listed tools place drawings. */
function shiftPressHarness(placementToolIds: readonly string[] = []): Harness {
  return buildToolSet({
    toolIds: ['a', 'b', SHIFT_TOOL_ID],
    placementToolIds,
    shiftPressToolIds: [SHIFT_TOOL_ID],
  });
}

test('every tool hears pressStarting on a press, the inactive ones included', () => {
  const harness = buildToolSet();
  harness.tools.selectTool('b');
  harness.log.length = 0;

  harness.tools.beginPress(10, 1, PLAIN_PRESS);

  expect(harness.log).toEqual(['a:pressStarting', 'b:pressStarting', 'c:pressStarting']);
});

test('a Shift press on empty space starts the Shift tool, clears the selection and reports the tool started', () => {
  const harness = shiftPressHarness();
  seedSelectedDrawing(harness);

  harness.tools.beginPress(50, 1, SHIFT_PRESS);

  expect(harness.startedTools).toEqual([SHIFT_TOOL_ID]);
  expect(harness.tools.selectedDrawing()).toBeNull();
  expect(harness.selections).toEqual([null]);
  expect(harness.log).toEqual([
    'a:pressStarting',
    'b:pressStarting',
    'c:pressStarting',
    'a:pointerLeave',
    'a:deactivate',
    'c:activate',
  ]);
});

test('a Shift press over a drawing starts the Shift tool while none is selected', () => {
  const harness = shiftPressHarness();
  seedDrawing(harness, 'a', 5);

  harness.tools.beginPress(5, 1, SHIFT_PRESS);

  expect(harness.startedTools).toEqual([SHIFT_TOOL_ID]);
  expect(harness.tools.selectedDrawing()).toBeNull();
});

test('a Shift press over a drawing while one is selected leaves the Shift tool off', () => {
  const harness = shiftPressHarness();
  const drawingId = seedSelectedDrawing(harness);

  harness.tools.beginPress(5, 1, SHIFT_PRESS);

  expect(harness.startedTools).toEqual([]);
  expect(harness.tools.selectedDrawing()).toEqual(selectionOf('a', drawingId, false, true));
  expect(harness.cursors).toEqual([]);
});

for (const { name, press } of PRESSES_WITHOUT_SHIFT_START) {
  test(`the Shift tool stays off on a press ${name}`, () => {
    const harness = shiftPressHarness();

    harness.tools.beginPress(50, 1, press);

    expect(harness.startedTools).toEqual([]);
    expect(harness.cursors).toEqual([]);
  });
}

test('a Shift press leaves the Shift tool off while the active tool owns its presses', () => {
  const harness = shiftPressHarness(['a']);

  harness.tools.beginPress(50, 1, SHIFT_PRESS);

  expect(harness.startedTools).toEqual([]);
  expect(harness.cursors).toEqual([]);
});

test('an own pane paints a tool that owns its presses and holds a result, and no tool that holds none', () => {
  const harness = buildToolSet({ toolIds: ['a', 'b'], placementToolIds: ['a', 'b'] });
  harness.holdingResult.add('b');
  harness.log.length = 0;

  harness.tools.drawOnOwnPane(paneTarget(createStateContext()), INDICATOR_PANE_ID);

  expect(paintLog(harness)).toEqual(['b:draw']);
});
