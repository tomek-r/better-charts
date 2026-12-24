import { expect, test } from '@playwright/test';
import type { ShownRange } from '../src/features/chart/engine/viewport/syncedView';
import { linkDateRange, linkMoments } from '../src/features/open-charts/linkedTimes';
import { minimalChart, recordingTimeCharts, type RecordingTimeChart } from './helpers/openChartsWindow';

/** The range the active chart shows when the date link starts. */
const SHOWN_RANGE: ShownRange = { fromSeconds: 1_700_000_000, toSeconds: 1_700_003_000 };

/** The range the active chart reports once it has scrolled on. */
const LATER_RANGE: ShownRange = { fromSeconds: 1_700_000_600, toSeconds: 1_700_003_600 };

/** The moment a click on a bar picked. */
const PICKED_MOMENT = 1_700_000_600;

/** The recorded chart named `key` among the ones a test linked. */
function recordingNamed(recordings: readonly RecordingTimeChart[], key: string): RecordingTimeChart {
  const named = recordings.filter((recording) => recording.chart.key === key);
  const recording = named.at(0);
  if (named.length !== 1 || recording === undefined) {
    throw new Error(`Expected exactly one recorded chart under "${key}".`);
  }
  return recording;
}

/** The charts the recordings stand for, which the links read. */
function chartsOf(recordings: readonly RecordingTimeChart[]) {
  return recordings.map(({ chart }) => chart);
}

/** Three charts linked to the range their active chart shows, and the function that unlinks the range. */
function linkedToShownRange() {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2', 'chart-3']);
  const active = recordingNamed(recordings, 'chart-1');
  active.showRange(SHOWN_RANGE);
  return { recordings, active, unlink: linkDateRange(chartsOf(recordings), 'chart-1') };
}

test('a picked moment goes to every other chart and not to the chart it was picked on', () => {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2', 'chart-3']);
  const picked = recordingNamed(recordings, 'chart-2');
  const unlink = linkMoments(chartsOf(recordings));

  picked.chart.workspace.momentPickedRef.current?.(PICKED_MOMENT);

  expect(recordingNamed(recordings, 'chart-1').shownMoments).toEqual([PICKED_MOMENT]);
  expect(picked.shownMoments).toEqual([]);
  expect(recordingNamed(recordings, 'chart-3').shownMoments).toEqual([PICKED_MOMENT]);
  unlink();
});

test('unlinking the moments stops a later pick reaching any chart', () => {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2']);
  const unlink = linkMoments(chartsOf(recordings));

  unlink();
  recordingNamed(recordings, 'chart-2').chart.workspace.momentPickedRef.current?.(PICKED_MOMENT);

  expect(recordingNamed(recordings, 'chart-1').chart.workspace.momentPickedRef.current).toBeUndefined();
  expect(recordingNamed(recordings, 'chart-1').shownMoments).toEqual([]);
});

test('linking a date range hands the range the active chart shows to the others and stops it following', () => {
  const { recordings, active, unlink } = linkedToShownRange();

  expect(active.followedRanges).toEqual([null]);
  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([SHOWN_RANGE]);
  expect(recordingNamed(recordings, 'chart-3').followedRanges).toEqual([SHOWN_RANGE]);
  unlink();
});

test('a report of the active chart reaches the other charts and a report of another chart reaches none', () => {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2', 'chart-3']);
  linkDateRange(chartsOf(recordings), 'chart-1');

  recordingNamed(recordings, 'chart-1').chart.workspace.rangeShownRef.current?.(LATER_RANGE);
  recordingNamed(recordings, 'chart-2').chart.workspace.rangeShownRef.current?.(SHOWN_RANGE);

  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([LATER_RANGE]);
  expect(recordingNamed(recordings, 'chart-3').followedRanges).toEqual([LATER_RANGE]);
});

test('an active chart without a shown range hands over nothing until it reports one', () => {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2']);
  linkDateRange(chartsOf(recordings), 'chart-1');

  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([]);

  recordingNamed(recordings, 'chart-1').chart.workspace.rangeShownRef.current?.(SHOWN_RANGE);

  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([SHOWN_RANGE]);
});

test('unlinking a date range ends the following on every chart', () => {
  const { recordings, active, unlink } = linkedToShownRange();

  unlink();
  active.chart.workspace.rangeShownRef.current?.(LATER_RANGE);

  expect(active.followedRanges).toEqual([null, null]);
  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([SHOWN_RANGE, null]);
  expect(recordingNamed(recordings, 'chart-3').followedRanges).toEqual([SHOWN_RANGE, null]);
});

test('a chart whose controller is not mounted is skipped', () => {
  const recordings = recordingTimeCharts(['chart-1', 'chart-2']);
  const charts = [...chartsOf(recordings), minimalChart('chart-3')];
  const active = recordingNamed(recordings, 'chart-1');
  active.showRange(SHOWN_RANGE);

  const unlinkMoments = linkMoments(charts);
  recordingNamed(recordings, 'chart-2').chart.workspace.momentPickedRef.current?.(PICKED_MOMENT);
  const unlinkDateRange = linkDateRange(charts, 'chart-1');

  expect(active.shownMoments).toEqual([PICKED_MOMENT]);
  expect(recordingNamed(recordings, 'chart-2').followedRanges).toEqual([SHOWN_RANGE]);
  unlinkMoments();
  unlinkDateRange();
});
