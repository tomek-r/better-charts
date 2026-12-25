import type { RefObject } from 'react';
import { ChartHistories } from './chartHistory';

/** The history itself, which the chart's recorder writes to. */
export interface ChartHistoryRecord {
  readonly histories: ChartHistories;
  /** True between an undo or a redo and the render that shows it, which the recorder lowers. */
  readonly restoringRef: RefObject<boolean>;
}

/** One chart's undo history, created outside React so its steps outlive the components that read them. */
export function createChartHistoryRecord(): ChartHistoryRecord {
  return { histories: new ChartHistories(), restoringRef: { current: false } };
}
