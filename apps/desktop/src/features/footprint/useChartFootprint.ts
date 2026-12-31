/*
 * The frontend's only door to the host's chart footprint: the rows, POC and value area of the bars
 * the host read whole, computed from the same precise tick feed the Pine scripts read.
 *
 * The chart footprint is off until `setChartFootprint` turns it on, and the host publishes nothing
 * while it is off. Listen before enabling: the window's read can finish before the command resolves.
 * A draw of a tick, seconds or range chart then follows the window with the bars it finished, which
 * merge into the footprints the window put in place.
 */
import { useEffect, type RefObject } from 'react';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type {
  ChartFootprintClosedEvent,
  ChartFootprintEvent,
  ChartFootprintFormingEvent,
  ChartFootprintRequest,
} from '../../shared/bridge/types';
import { errorText } from '../../shared/errorText';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';
import type { ChartBridge } from '../bridge/chartBridge';
import type { VolumeFootprintAppearance } from '../chart/engine/barStyle/barStyleAppearance';
import type { BarFootprint } from '../chart/engine/barStyle/volumeFootprint/footprintData';
import { NO_FOOTPRINT_NOTICES } from '../chart/engine/legend/footprintNotice';
import type { ChartController } from '../chart/engine/surface/chartController';
import type { ChartFootprintView } from '../chart/engine/surface/chartFootprintView';
import { readBarFootprint } from './footprintRead';
import { useFootprintRequest } from './useFootprintRequest';

const CHART_FOOTPRINT_EVENT = 'chart-footprint';
const CHART_FOOTPRINT_CLOSED_EVENT = 'chart-footprint-closed';
const CHART_FOOTPRINT_FORMING_EVENT = 'chart-footprint-forming';

/**
 * Turns the chart footprint on with `request`, or off with `null`. A request the host cannot publish
 * rejects with its reason, so the chart never draws rows the host would not compute.
 */
async function setChartFootprint(bridge: ChartBridge, request: ChartFootprintRequest | null): Promise<void> {
  await bridge.invoke('set_chart_footprint', { settings: request });
}

/** Listens for one footprint event kind, handing the handler its payload. */
function listenFootprintPayload<Payload>(
  bridge: ChartBridge,
  eventName: string,
  onPayload: (payload: Payload) => void,
): Promise<UnlistenFn> {
  return bridge.listen<Payload>(eventName, onPayload);
}

/** Listens for the loaded window's footprints: one payload per finished read, complete bars only. */
function listenChartFootprint(
  bridge: ChartBridge,
  onFootprint: (footprint: ChartFootprintEvent) => void,
): Promise<UnlistenFn> {
  return listenFootprintPayload(bridge, CHART_FOOTPRINT_EVENT, onFootprint);
}

/** Listens for the bars a draw of a tick, seconds or range chart finished, oldest first. */
function listenChartFootprintClosed(
  bridge: ChartBridge,
  onClosed: (closed: ChartFootprintClosedEvent) => void,
): Promise<UnlistenFn> {
  return listenFootprintPayload(bridge, CHART_FOOTPRINT_CLOSED_EVENT, onClosed);
}

/** Listens for the forming bar's footprint, after each whole re-read of its ticks. */
function listenChartFootprintForming(
  bridge: ChartBridge,
  onForming: (forming: ChartFootprintFormingEvent) => void,
): Promise<UnlistenFn> {
  return listenFootprintPayload(bridge, CHART_FOOTPRINT_FORMING_EVENT, onForming);
}

/** The chart the footprint bars are drawn on, how it draws them and which symbol it shows them for. */
export interface ChartFootprintSource {
  readonly chart: RefObject<ChartController | null>;
  /** The footprint appearance while that style draws the bars; null while another bar style does. */
  readonly appearance: VolumeFootprintAppearance | null;
  readonly symbol: string | undefined;
  readonly timeframe: string | undefined;
  /** The chart's own bridge, which carries the footprint command and its three footprint events. */
  readonly bridge: ChartBridge;
}

/**
 * The footprint the hook already holds for the bar still forming, which a window read never carries: the newest bar
 * it holds, kept only while that bar opens after every bar of the window.
 */
function formingFootprintOf(
  byBar: ReadonlyMap<number, BarFootprint>,
  bars: ChartFootprintEvent['bars'],
): BarFootprint | null {
  let newestMs = Number.NEGATIVE_INFINITY;
  let forming: BarFootprint | null = null;
  for (const footprint of byBar.values()) {
    if (footprint.openMs > newestMs) {
      newestMs = footprint.openMs;
      forming = footprint;
    }
  }
  if (forming === null) {
    return null;
  }
  // A bar the window lists is the window's own copy of it, so only a bar opening after all of them is still forming.
  const carried = bars.some((bar) => bar.openMs >= newestMs);
  return carried ? null : forming;
}

/**
 * Keeps the host's chart footprint on for exactly as long as the volume footprint style draws the bars, and
 * hands every footprint it publishes to the bar style series. A report the host makes for another symbol or
 * timeframe describes a chart that is not this one, so it is dropped. The host is asked again only for a request
 * whose rows or percent settings differ, so a recolour or a theme switch never makes it publish the window again.
 */
export function useChartFootprint({ chart, appearance, symbol, timeframe, bridge }: ChartFootprintSource): void {
  const notifyError = useNotifyError();
  // The request alone drives the host, and it is the same object while the appearance asks for the same footprints:
  // a colour edit rebuilds the appearance without restarting anything here.
  const request = useFootprintRequest(appearance);
  // Whether the footprint style draws the bars: the request exists only while that style does.
  const drawn = request !== null;
  useEffect(() => {
    if (request === null || symbol === undefined || timeframe === undefined) {
      return;
    }
    const byBar = new Map<number, BarFootprint>();
    // The newest bar the host read only partly, which the legend reports until the next whole window read.
    let incompleteBeforeMs: number | null = null;
    const withFootprintView = (write: (view: ChartFootprintView) => void) => {
      const shown = chart.current;
      if (shown !== null) {
        write(shown.footprints);
      }
    };
    // Every footprint the hook holds goes to the series as one set, so one write lands them all together.
    const publish = () => {
      withFootprintView((view) => {
        view.setFootprints([...byBar.values()]);
        view.setNotices({ incompleteBeforeMs });
      });
    };
    // The forming bar alone: it says nothing about the ticks that were read only part way in, so the legend is
    // left as it is and the series rewrites that one bar's point.
    const publishForming = (footprint: BarFootprint) => {
      withFootprintView((view) => view.setFormingFootprint(footprint));
    };
    const acceptFootprint = (event: ChartFootprintEvent) => {
      if (event.symbol !== symbol || event.timeframe !== timeframe) {
        return;
      }
      incompleteBeforeMs = event.incompleteBefore;
      // A window lists only the bars the host read whole, so the bar still forming is not one of them: the footprint
      // its own read put here stays, or that bar would drop back to a plain candle until the next forming read.
      const forming = formingFootprintOf(byBar, event.bars);
      byBar.clear();
      for (const bar of event.bars) {
        byBar.set(bar.openMs, readBarFootprint(bar));
      }
      if (forming !== null) {
        byBar.set(forming.openMs, forming);
      }
      publish();
    };
    // The bars a finished draw lists replace the footprints held for them and leave every other bar's, since the host
    // names only the bars that draw finished. The notice speaks of the window's read, so it stays as it is.
    const acceptClosed = (event: ChartFootprintClosedEvent) => {
      if (event.symbol !== symbol || event.timeframe !== timeframe || event.bars.length === 0) {
        return;
      }
      for (const bar of event.bars) {
        byBar.set(bar.openMs, readBarFootprint(bar));
      }
      publish();
    };
    const acceptForming = (event: ChartFootprintFormingEvent) => {
      const bar = event.bar;
      if (bar === null || event.symbol !== symbol || event.timeframe !== timeframe) {
        return;
      }
      const footprint = readBarFootprint(bar);
      byBar.set(footprint.openMs, footprint);
      publishForming(footprint);
    };
    const subscriptions = new SubscriptionScope();
    let live = true;
    const report = (error: unknown) => {
      if (live) {
        notifyError(errorText(error));
      }
    };
    // Every listener stands before the footprint turns on: a window event missed while one still registered
    // would lose its bars for good, because a closed event carries only the bars a draw finished, not a window.
    const enableFootprint = async () => {
      await subscriptions.register([
        listenChartFootprint(bridge, acceptFootprint),
        listenChartFootprintClosed(bridge, acceptClosed),
        listenChartFootprintForming(bridge, acceptForming),
      ]);
      if (live) {
        await setChartFootprint(bridge, request);
      }
    };
    void enableFootprint().catch(report);
    return () => {
      live = false;
      subscriptions.dispose();
      // The host publishes nothing while the footprint is off, so the style cannot keep costing it reads.
      void setChartFootprint(bridge, null).catch(() => undefined);
    };
  }, [bridge, chart, notifyError, request, symbol, timeframe]);
  // Rows of another symbol, of another chart or of a style that left must not stay painted on these bars. A
  // re-run that keeps the chart, the symbol and the timeframe keeps the paint: the host's next window replaces
  // the columns where they stand, where clearing them first would blank them for a frame.
  useEffect(() => {
    if (!drawn || symbol === undefined || timeframe === undefined) {
      return;
    }
    // The controller the columns were painted on: the cleanup clears that chart, not whichever the ref holds then.
    const painted = chart.current;
    return () => {
      painted?.footprints.setFootprints([]);
      painted?.footprints.setNotices(NO_FOOTPRINT_NOTICES);
    };
  }, [chart, drawn, symbol, timeframe]);
}
