import { useEffect, useRef, useState } from 'react';
import { useChartResources } from '../ChartWorkspaceProvider';
import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import { chartScopeKey, type ChartScope } from '../useChartScope';
import { useChartHistoryRecording } from './ChartHistoryProvider';
import type { ChartHistoryState } from './chartHistory';

/**
 * Turns every change of the chart's drawings and of the settings it keeps into one step of its
 * history, and opens the history of the scope whose stored drawings are on the chart. `restoredScope`
 * is that scope, the answer of the drawing persistence hook.
 */
export function useChartHistoryRecorder(restoredScope: ChartScope | undefined): void {
  const { chart } = useChartResources();
  const { kept } = useChartSettings();
  const { histories, restoringRef } = useChartHistoryRecording();
  /**
   * How often the drawings changed, counted rather than read: a command that changes the drawings and
   * the settings in one event renders once, so the step it caused is recorded once.
   */
  const [revision, setRevision] = useState(0);
  /** The scope whose history is open, which the chart records into until another scope arrives. */
  const openedScope = useRef<ChartScope | undefined>(undefined);

  useEffect(() => {
    const drawings = chart.current?.drawings;
    if (!drawings) {
      return;
    }
    return drawings.subscribeChanges(() => setRevision((count) => count + 1));
  }, [chart]);

  useEffect(() => {
    const scopeKey = chartScopeKey(restoredScope);
    const drawings = chart.current?.drawings;
    if (!restoredScope || !scopeKey || !kept || !drawings) {
      // No scope, no kept settings or no chart: there is nothing to record, so no history stays open.
      histories.close();
      openedScope.current = undefined;
      return;
    }
    const state: ChartHistoryState = { drawings: drawings.exportRecords(), settings: kept };
    if (restoredScope !== openedScope.current) {
      histories.open(scopeKey, state);
      openedScope.current = restoredScope;
      restoringRef.current = false;
      return;
    }
    if (restoringRef.current) {
      restoringRef.current = false;
      histories.settle(state);
      return;
    }
    histories.record(state);
  }, [chart, histories, kept, restoringRef, restoredScope, revision]);
}
