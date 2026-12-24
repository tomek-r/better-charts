import type { Mt5DataAdapter } from '../engine/bars/mt5DataAdapter';
import type { ChartController } from '../engine/surface/chartController';
import type { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';

type NotifyError = ReturnType<typeof useNotifyError>;

/** The workspace values a chart was built for: a chart comes back only for the same ones. */
export interface ChartBuildTarget {
  host: HTMLDivElement;
  notifyError: NotifyError;
  newDrawingStarted: () => void;
}

/** What a chart runs while it lives, torn down together whether its building finished or threw. */
export interface ChartRuntime {
  instance: ChartController | undefined;
  adapter: Mt5DataAdapter;
  stopWatchingTextEdits: (() => void) | undefined;
  stopWatchingMarket: (() => void) | undefined;
}

/** One chart the workspace built, with the target it was built for; a build that threw has no instance. */
export type ChartBuild = ChartRuntime & ChartBuildTarget;

/**
 * One workspace's chart whose teardown waits on a microtask. React's development build runs a newly
 * mounted effect twice in the same commit, cleanup before the second run, and the chart's panes attach
 * their listeners to the chart of the first run; the second run takes that same chart back, and the
 * deferred teardown drops, while the workspace target stays the same.
 */
export interface ChartTeardownRecord {
  pending: ChartBuild | undefined;
}

export function createChartTeardownRecord(): ChartTeardownRecord {
  return { pending: undefined };
}

/** Stops both watches of a chart and releases its controller and its adapter. */
export function tearDownChart(runtime: ChartRuntime): void {
  runtime.stopWatchingTextEdits?.();
  runtime.stopWatchingMarket?.();
  runtime.instance?.destroy();
  runtime.adapter.dispose();
}

export function deferChartTeardown(record: ChartTeardownRecord, build: ChartBuild): void {
  record.pending = build;
  queueMicrotask(() => {
    if (record.pending !== build) {
      return;
    }
    record.pending = undefined;
    tearDownChart(build);
  });
}

function isSameChartTarget(build: ChartBuild, buildTarget: ChartBuildTarget): boolean {
  return (
    build.host === buildTarget.host &&
    build.notifyError === buildTarget.notifyError &&
    build.newDrawingStarted === buildTarget.newDrawingStarted
  );
}

/** Hands the waiting chart back for the same target, or tears it down now when the target changed. */
export function takeBackChart(record: ChartTeardownRecord, buildTarget: ChartBuildTarget): ChartBuild | undefined {
  const waiting = record.pending;
  if (waiting === undefined) {
    return undefined;
  }
  record.pending = undefined;
  if (!isSameChartTarget(waiting, buildTarget)) {
    tearDownChart(waiting);
    return undefined;
  }
  return waiting;
}
