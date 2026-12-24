import { invoke } from '@tauri-apps/api/core';
import type { ChartScope } from './useChartScope';

/** Answers whether the closed chart's work moved; a refusal rejects. */
const TAKE_OVER_COMMAND = 'take_over_closed_chart_work';

/** The take-overs still running, one per scope, so the drawings and settings loads share it. */
const pendingTakeOvers = new Map<string, Promise<void>>();

/** Built here rather than imported: the scope module reaches the stores, so its helper would close a cycle. */
function closedChartWorkKey({ chartId, accountKey, symbol }: ChartScope): string {
  return JSON.stringify([chartId, accountKey, symbol]);
}

async function requestClosedChartWork({ chartId, accountKey, symbol }: ChartScope): Promise<void> {
  await invoke(TAKE_OVER_COMMAND, { chartId, accountKey, symbol });
}

/**
 * Moves the drawings and settings of the most recently closed chart of this account and symbol
 * onto this chart, before either is loaded. A load that ran before would show an empty chart,
 * whose next save would hide the moved work. Calls for the same scope share the running request;
 * a settled one is forgotten, so the symbol opened again later asks again. A refusal rejects, so
 * a load never goes on as if nothing had been saved.
 */
export function takeOverClosedChartWork(scope: ChartScope): Promise<void> {
  const key = closedChartWorkKey(scope);
  const running = pendingTakeOvers.get(key);
  if (running) {
    return running;
  }
  const takeOver = requestClosedChartWork(scope).finally(() => {
    pendingTakeOvers.delete(key);
  });
  pendingTakeOvers.set(key, takeOver);
  return takeOver;
}
