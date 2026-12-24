import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/**
 * One chart's door to the bridge commands and chart events. With a chart id, every command carries it
 * and every listener drops payloads that name another chart; without one, the arguments go untouched
 * and every payload is delivered, as for the app's single chart before it learns its id.
 */
export interface ChartBridge {
  invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer>;
  listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<UnlistenFn>;
}

/** The chart a payload names, or undefined when the payload names none. */
function payloadChartId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || !('chartId' in payload)) {
    return undefined;
  }
  const named = payload.chartId;
  return typeof named === 'string' ? named : undefined;
}

/** Whether a chart hears a payload: one naming no chart is every chart's, and the unscoped chart hears all. */
function hearsPayload(chartId: string | undefined, payload: unknown): boolean {
  if (chartId === undefined) {
    return true;
  }
  const named = payloadChartId(payload);
  return named === undefined || named === chartId;
}

/** One chart's bridge to the host: with `chartId` it scopes every command and event to that chart. */
export function createChartBridge(chartId?: string): ChartBridge {
  return {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      if (chartId !== undefined) {
        return invoke<Answer>(command, { ...args, chartId });
      }
      return args === undefined ? invoke<Answer>(command) : invoke<Answer>(command, args);
    },
    listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<UnlistenFn> {
      return listen<Payload>(eventName, (event) => {
        if (hearsPayload(chartId, event.payload)) {
          onPayload(event.payload);
        }
      });
    },
  };
}
