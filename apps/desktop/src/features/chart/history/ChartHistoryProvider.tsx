import { createContext, useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import { samePlainValue } from '../../../shared/samePlainValue';
import type { ChartDrawingRecord } from '../engine/drawings/drawingRecord';
import { useChartResources } from '../ChartWorkspaceProvider';
import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import { type ChartHistories, type ChartHistoryState, type ChartHistorySteps } from './chartHistory';
import { createChartHistoryRecord, type ChartHistoryRecord } from './chartHistoryRecord';

/** What the history offers the chart: the ways to move through its steps. */
export interface ChartHistoryCommands {
  undo(): void;
  redo(): void;
}

/** The history and its restoring flag, which the chart's recorder writes to. */
export type ChartHistoryRecording = ChartHistoryRecord;

/** The history of the chart with its commands, shared by its recorder and every undo and redo control. */
interface ChartHistoryStore extends ChartHistoryRecording, ChartHistoryCommands {}

/** How an external store reads the steps of a history. */
interface ChartHistoryStepsStore {
  subscribe(listener: () => void): () => void;
  snapshot(): ChartHistorySteps;
}

const ChartHistoryContext = createContext<ChartHistoryStore | null>(null);

/** The chart's drawings, which a history step puts its records back on. */
type ChartDrawings = NonNullable<NonNullable<ReturnType<typeof useChartResources>['chart']['current']>['drawings']>;

/** The steps of `histories` as an external store reads them: both functions stay the same for that history. */
function historyStepsStore(histories: ChartHistories): ChartHistoryStepsStore {
  return {
    subscribe: (listener) => histories.subscribe(listener),
    snapshot: () => histories.steps(),
  };
}

/** Whether the records still hold that tool's drawing with that id. */
function holdsDrawing(records: readonly ChartDrawingRecord[], toolId: string, drawingId: string): boolean {
  return records.some((record) => record.toolId === toolId && record.id === drawingId);
}

/** Puts a step's records on the chart, and answers whether they changed anything on it. */
function restoreDrawings(drawings: ChartDrawings, records: ChartHistoryState['drawings']): boolean {
  if (samePlainValue(drawings.exportRecords(), records)) {
    return false;
  }
  // Replacing the records clears the selection, so the drawing the user had keeps it while it is still held.
  const remembered = drawings.selected();
  drawings.replaceRecords(records);
  drawings.drawingsChanged();
  if (remembered !== null && holdsDrawing(records, remembered.toolId, remembered.drawingId)) {
    drawings.select(remembered.toolId, remembered.drawingId);
  }
  return true;
}

/**
 * The undo and redo of the chart a record holds: two places that show one chart move through its
 * one history, and each step is put back on the chart once.
 */
export function ChartHistoryScope({ record, children }: { record: ChartHistoryRecord; children: ReactNode }) {
  const { histories, restoringRef } = record;
  const { chart } = useChartResources();
  const { kept, keep } = useChartSettings();

  const restoreStep = useCallback(
    (take: () => ChartHistoryState | null) => {
      const drawings = chart.current?.drawings;
      // Without a chart there is nothing to put a step back on, so no step is taken off the history.
      if (!drawings) {
        return;
      }
      const answer = take();
      if (answer === null) {
        return;
      }
      const drawingsRestored = restoreDrawings(drawings, answer.drawings);
      const settingsRestored = kept !== undefined && !samePlainValue(kept, answer.settings);
      if (settingsRestored) {
        keep(answer.settings);
      }
      // With nothing restored no render follows, and a flag left up would swallow the user's next step.
      restoringRef.current = drawingsRestored || settingsRestored;
    },
    [chart, keep, kept, restoringRef],
  );

  const undo = useCallback(() => restoreStep(() => histories.undo()), [histories, restoreStep]);
  const redo = useCallback(() => restoreStep(() => histories.redo()), [histories, restoreStep]);

  const store = useMemo<ChartHistoryStore>(() => ({ ...record, undo, redo }), [record, redo, undo]);

  return <ChartHistoryContext value={store}>{children}</ChartHistoryContext>;
}

/**
 * The chart's undo history: every change of its drawings and of the settings it keeps is one step,
 * and undo or redo puts one step back on the chart. The steps live as long as the chart does.
 */
export function ChartHistoryProvider({ children }: { children: ReactNode }) {
  // One record for the lifetime of the chart, so its steps outlive the scope on screen.
  const [record] = useState<ChartHistoryRecord>(createChartHistoryRecord);
  return <ChartHistoryScope record={record}>{children}</ChartHistoryScope>;
}

/** The undo and redo commands of the chart's history. */
export function useChartHistoryCommands(): ChartHistoryCommands {
  const { undo, redo } = useRequiredContext(
    ChartHistoryContext,
    'useChartHistoryCommands must be used inside ChartHistoryProvider.',
  );
  return useMemo<ChartHistoryCommands>(() => ({ undo, redo }), [redo, undo]);
}

/** What the chart's history can undo and redo. */
export function useChartHistorySteps(): ChartHistorySteps {
  const { histories } = useRequiredContext(
    ChartHistoryContext,
    'useChartHistorySteps must be used inside ChartHistoryProvider.',
  );
  const { subscribe, snapshot } = useMemo(() => historyStepsStore(histories), [histories]);
  return useSyncExternalStore(subscribe, snapshot);
}

/** The history and its restoring flag, which the chart's recorder writes to. */
export function useChartHistoryRecording(): ChartHistoryRecording {
  const { histories, restoringRef } = useRequiredContext(
    ChartHistoryContext,
    'useChartHistoryRecording must be used inside ChartHistoryProvider.',
  );
  return useMemo<ChartHistoryRecording>(() => ({ histories, restoringRef }), [histories, restoringRef]);
}
