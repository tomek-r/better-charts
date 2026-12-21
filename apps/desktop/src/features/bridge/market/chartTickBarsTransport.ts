/**
 * The frontend's only door to the host's chart tick bars: the bars of the interval on screen, which the
 * host groups from the same raw ticks the chart used to read and walk itself.
 *
 * The host reads nothing until `show` starts a read, and publishes one draw per command on the
 * `chart-tick-bars` event. Listen before showing: the opening draw can be published before the command
 * resolves.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import type { TickGrouping } from '../../../shared/bridge/chartIntervals';
import type { ChartTickBarsEvent } from '../../../shared/bridge/types';

export const CHART_TICK_BARS_EVENT = 'chart-tick-bars';

/**
 * The price a tick-built interval's bars are built from, as the host reads it: the bid, the last trade, or `null`
 * to follow the symbol's MT5 chart mode.
 */
export type ChartTickPriceBasis = 'bid' | 'last' | null;

/** What the chart asks the host to draw an interval's bars for. */
export interface ChartTickBarsRequest {
  symbol: string;
  interval: string;
  /** How the interval groups the symbol's ticks, which the host builds its bars with. */
  grouping: TickGrouping;
  /** The chart's choice of the price the bars are built from; `null` follows the symbol's MT5 chart mode. */
  priceBasis: ChartTickPriceBasis;
  /** The bars the chart shows at once, which its opening draw and every older page hold: one to five hundred. */
  paneBars: number;
  /** The newest instant the chart is known to have reached; the host reads the half-open second past it. */
  newestMs: number;
}

/** The host's tick read, as the chart drives it: one draw per command, published on the event. */
export interface ChartTickBarsPort {
  /** Draws `interval`'s bars of `symbol`, replacing any read in flight. */
  show(request: ChartTickBarsRequest): Promise<void>;
  /**
   * Draws the bars before the oldest one the chart holds: a range read pages back until its series
   * holds `olderBars` bars more than it drew, then publishes one rebuilt draw; other intervals read
   * one older page.
   */
  requestOlder(olderBars: number): Promise<void>;
  /** Drops the read, so the host reads no more of that interval's ticks. */
  stop(): Promise<void>;
  /** Takes every draw the host publishes, and answers with the way to stop taking them. */
  subscribe(onDraw: (draw: ChartTickBarsEvent) => void): () => void;
}

/**
 * The grouping as the host reads it: one bar per `count` ticks, per `count` seconds of the broker day,
 * or per `count` ticks of the symbol's price range.
 */
function groupingPayloadOf(grouping: TickGrouping): { kind: TickGrouping['kind']; count: number } {
  switch (grouping.kind) {
    case 'ticks':
      return { kind: 'ticks', count: grouping.ticksPerBar };
    case 'seconds':
      return { kind: 'seconds', count: grouping.seconds };
    case 'range':
      return { kind: 'range', count: grouping.rangeTicks };
  }
}

/** The chart's own tick read of the host's bars. */
export function createChartTickBarsPort(): ChartTickBarsPort {
  /** Ends the live subscription; unset while the chart is not listening. */
  let endSubscription: (() => void) | undefined;
  /** Settles once the latest subscription's listener is registered, which a read waits for before it starts. */
  let listenerRegistered: Promise<unknown> = Promise.resolve();

  return {
    async show(request) {
      // The opening draw can land before the command resolves, so the listener must already be in place.
      await listenerRegistered;
      await invoke('show_chart_tick_bars', {
        symbol: request.symbol,
        interval: request.interval,
        grouping: groupingPayloadOf(request.grouping),
        priceBasis: request.priceBasis,
        paneBars: request.paneBars,
        newestMs: request.newestMs,
      });
    },

    async requestOlder(olderBars) {
      await invoke('request_older_chart_tick_bars', { olderBars });
    },

    async stop() {
      await invoke('stop_chart_tick_bars');
    },

    subscribe(onDraw) {
      endSubscription?.();
      let listening = true;
      const registration = listen<ChartTickBarsEvent>(CHART_TICK_BARS_EVENT, (event) => {
        if (listening) {
          onDraw(event.payload);
        }
      });
      // A subscription dropped before `listen` resolved still drops its listener once it can.
      const unsubscribe = () => {
        if (!listening) {
          return;
        }
        listening = false;
        void registration.then((unlisten) => unlisten());
      };
      endSubscription = unsubscribe;
      listenerRegistered = registration.catch(() => undefined);
      return unsubscribe;
    },
  };
}
