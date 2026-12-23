import { test, expect } from '@playwright/test';
import { createFakeMarketDataPort, profileResultFor } from './helpers/fakeMarketDataPort';
import { createFakeToolHost, SLOT_WIDTH_PX, FAKE_SYMBOL } from './helpers/fakeToolHost';
import { createProfileToolSession, importRecordsBeforeBars } from './helpers/profileToolSession';
import { FixedRangeProfileTool } from '../src/features/tools/fixedRangeProfile/fixedRangeProfileTool';
import { fixedRangeKind } from '../src/features/tools/fixedRangeProfile/profileRangeKind';
import {
  anchoredVolumeProfileKind,
  OPEN_END_MS,
} from '../src/features/tools/anchoredVolumeProfile/anchoredVolumeProfileKind';
import { CHART_TOOL_PLUGINS, findChartToolPlugin } from '../src/features/tools/registry';

const PANE_Y = 200;
const MINUTE_SECONDS = 60;
/** The third bar opens at 1_140 s; a press at the middle of its slot starts there. */
const START_TIME_MS = 1_140_000;
const START_X = SLOT_WIDTH_PX * 2 + SLOT_WIDTH_PX / 2;
const START_HANDLE_X = SLOT_WIDTH_PX * 2;
const DRAG_X = SLOT_WIDTH_PX * 4 + SLOT_WIDTH_PX / 2;
const DRAGGED_START_HANDLE_X = SLOT_WIDTH_PX * 4;
const DRAGGED_START_TIME_MS = 1_260_000;
const PAST_NEWEST_X = SLOT_WIDTH_PX * 10 + SLOT_WIDTH_PX / 2;
const NEWEST_OPEN_MS = 1_560_000;
const OLDER_START_MS = 900_000;
const FIXED_SECOND_X = SLOT_WIDTH_PX * 6 + SLOT_WIDTH_PX / 2;
const ANCHORED_START_X = SLOT_WIDTH_PX * 8 + SLOT_WIDTH_PX / 2;
const ANCHORED_START_TIME_MS = 1_500_000;
const INSIDE_MOVED_RIGHT_EDGE_X = SLOT_WIDTH_PX * 9 + SLOT_WIDTH_PX / 2;

function pressOnce(tool: FixedRangeProfileTool, x: number): void {
  tool.pointerDown(x, PANE_Y, 'startNewDrawing');
  tool.pointerUp('released');
}

function appendNewestMinuteBar(fakeHost: ReturnType<typeof createFakeToolHost>): void {
  const bars = fakeHost.barSeries.bars;
  const newest = bars.at(-1);
  if (newest === undefined) {
    return;
  }
  fakeHost.barSeries.bars = [...bars, { ...newest, time: newest.time + MINUTE_SECONDS }];
}

test('one press places an anchored profile whose record holds one start point', () => {
  const { tool, fakeHost } = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(tool, START_X);

  const drawings = tool.testApi().drawings();
  expect(drawings).toHaveLength(1);
  expect(fakeHost.placedIds).toEqual([drawings[0].id]);
  expect(tool.drawings.exportRecords()[0].points).toEqual([{ timeMs: START_TIME_MS, price: null }]);
});

test('a press right of the newest bar starts at the newest bar', () => {
  const { tool } = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(tool, PAST_NEWEST_X);
  expect(tool.drawings.exportRecords()[0].points).toEqual([{ timeMs: NEWEST_OPEN_MS, price: null }]);
});

test('the anchored request starts at its bar and stays live to the open end', () => {
  const { market, tool } = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(tool, START_X);

  expect(market.requests).toHaveLength(1);
  const [request] = market.requests;
  expect(request.fromMs).toBe(START_TIME_MS);
  expect(request.endMs).toBeLessThan(OPEN_END_MS);
  expect(request.liveUntilMs).toBe(OPEN_END_MS);
});

test('a new bar moves the right edge while the drawing keeps one queued request', () => {
  const { market, fakeHost, tool } = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(tool, START_X);
  const [drawing] = tool.testApi().drawings();

  expect(tool.drawings.hits(drawing.id, INSIDE_MOVED_RIGHT_EDGE_X, PANE_Y)).toBe(false);
  appendNewestMinuteBar(fakeHost);
  tool.barsChanged();

  expect(tool.drawings.hits(drawing.id, INSIDE_MOVED_RIGHT_EDGE_X, PANE_Y)).toBe(true);
  expect(market.requests).toHaveLength(1);
  expect(market.requests[0].liveUntilMs).toBe(OPEN_END_MS);
});

test('dragging the single start handle moves the start and clamps at the newest bar', () => {
  const { fakeHost, tool } = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(tool, START_X);
  const [drawing] = tool.testApi().drawings();
  tool.drawings.select(drawing.id);

  expect(tool.pointerDown(START_HANDLE_X, PANE_Y, 'editExistingDrawing')).toBe(true);
  tool.pointerMove(DRAG_X);
  tool.pointerUp('released');
  expect(fakeHost.changeCount()).toBe(1);
  expect(tool.testApi().drawings()[0].range.fromMs).toBe(DRAGGED_START_TIME_MS);

  expect(tool.pointerDown(DRAGGED_START_HANDLE_X, PANE_Y, 'editExistingDrawing')).toBe(true);
  tool.pointerMove(PAST_NEWEST_X);
  tool.pointerUp('released');
  expect(fakeHost.changeCount()).toBe(2);
  expect(tool.testApi().drawings()[0].range.fromMs).toBe(NEWEST_OPEN_MS);
});

test('a restored anchor waits for bars and then requests from its own start', () => {
  const source = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(source.tool, START_X);
  const records = source.tool.drawings.exportRecords();

  const target = createProfileToolSession(anchoredVolumeProfileKind);
  importRecordsBeforeBars(target, records);
  expect(target.market.requests[0].fromMs).toBe(START_TIME_MS);
});

test('an anchor older than the loaded bars stays and requests from its own time', () => {
  const source = createProfileToolSession(anchoredVolumeProfileKind);
  pressOnce(source.tool, START_X);
  const [record] = source.tool.drawings.exportRecords();

  const target = createProfileToolSession(anchoredVolumeProfileKind);
  target.tool.drawings.importRecords([{ ...record, points: [{ timeMs: OLDER_START_MS, price: null }] }]);

  expect(target.tool.drawings.exportRecords()[0].points).toEqual([{ timeMs: OLDER_START_MS, price: null }]);
  expect(target.market.requests).toHaveLength(1);
  expect(target.market.requests[0].fromMs).toBe(OLDER_START_MS);
});

test('a fixed range and an anchored profile on the same port never load at once', () => {
  const market = createFakeMarketDataPort();
  const fixedHost = createFakeToolHost(market.port);
  const anchoredHost = createFakeToolHost(market.port);
  const fixedTool = new FixedRangeProfileTool(fixedHost.host, fixedRangeKind);
  const anchoredTool = new FixedRangeProfileTool(anchoredHost.host, anchoredVolumeProfileKind);

  fixedTool.pointerDown(START_X, PANE_Y, 'startNewDrawing');
  fixedTool.pointerUp('released');
  fixedTool.pointerDown(FIXED_SECOND_X, PANE_Y, 'startNewDrawing');
  fixedTool.pointerUp('released');
  pressOnce(anchoredTool, ANCHORED_START_X);

  expect(market.requests).toHaveLength(1);
  const inFlight = market.requests.at(-1);
  if (inFlight === undefined) {
    throw new Error('expected one profile request in flight');
  }
  market.publisher.publishTickProfile(profileResultFor(inFlight, FAKE_SYMBOL));
  expect(market.requests).toHaveLength(2);
  expect(market.requests.map((request) => request.fromMs).sort()).toEqual([START_TIME_MS, ANCHORED_START_TIME_MS]);
});

test('the rail lists the anchored volume profile', () => {
  const plugin = findChartToolPlugin('anchoredVolumeProfile');
  expect(plugin?.label).toBe('Anchored volume profile');
  expect(plugin?.railGroup).toEqual({
    id: 'forecastMeasure',
    label: 'Forecasting and measuring tools',
    section: 'Volume-based',
  });
  const ids = CHART_TOOL_PLUGINS.map((entry) => entry.id);
  expect(ids.indexOf('anchoredVolumeProfile')).toBe(ids.indexOf('anchoredVwap') + 1);
});
