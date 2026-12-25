import type { ShownRange } from '../chart/engine/viewport/syncedView';
import type { OpenChart } from './openChart';
import { handToOtherCharts } from './otherCharts';

/** Hands the moment one chart picked to every other chart, whose view goes to it. */
function handMomentToOthers(charts: readonly OpenChart[], originKey: string, timeSeconds: number): void {
  handToOtherCharts(charts, originKey, (chart) => chart.workspace.chart.current?.syncedView.goToMoment(timeSeconds));
}

/** Hands the range one chart shows to every other chart, whose view follows it. */
function handRangeToOthers(charts: readonly OpenChart[], originKey: string, range: ShownRange): void {
  handToOtherCharts(charts, originKey, (chart) => chart.workspace.chart.current?.syncedView.followRange(range));
}

/** Stops every chart following the range it was handed. */
function endFollowing(charts: readonly OpenChart[]): void {
  for (const chart of charts) {
    chart.workspace.chart.current?.syncedView.followRange(null);
  }
}

/**
 * Links `charts` so the moment the user picks on one chart is the moment every other chart goes to, and
 * returns the function that unlinks them: it clears every listener, so a later pick reaches none.
 *
 * Only the user's own click calls a chart's onMomentPicked listener, because `goToMoment` never reports a
 * moment, so a moment handed to another chart never comes back.
 */
export function linkMoments(charts: readonly OpenChart[]): () => void {
  for (const chart of charts) {
    chart.workspace.momentPickedRef.current = (timeSeconds) => handMomentToOthers(charts, chart.key, timeSeconds);
  }
  return () => {
    for (const chart of charts) {
      chart.workspace.momentPickedRef.current = undefined;
    }
  };
}

/**
 * Links `charts` so every chart but the active one follows the range the active chart shows: the range it
 * shows now is handed on at once and every report of it is handed on again. The active chart follows
 * nothing, so it never moves because another chart asked it to.
 *
 * The returned function unlinks them: it clears the active chart's listener and stops every chart
 * following, so no chart moves with a range another chart no longer shows.
 */
export function linkDateRange(charts: readonly OpenChart[], activeKey: string): () => void {
  const active = charts.find((chart) => chart.key === activeKey);
  if (active === undefined) {
    return () => undefined;
  }
  const activeView = active.workspace.chart.current?.syncedView;
  activeView?.followRange(null);
  const shown = activeView?.shownRange() ?? null;
  if (shown !== null) {
    handRangeToOthers(charts, activeKey, shown);
  }
  // A report is also made for the view another chart asked for, so only the active chart's is handed on.
  active.workspace.rangeShownRef.current = (range) => handRangeToOthers(charts, activeKey, range);
  return () => {
    active.workspace.rangeShownRef.current = undefined;
    endFollowing(charts);
  };
}
