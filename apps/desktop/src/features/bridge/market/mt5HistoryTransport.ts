import type { HistoryTransport } from '../../chart/engine/bars/mt5DataAdapter';
import type { ChartBridge } from '../chartBridge';

/** The chart's history requests, carried by the desktop backend's bridge commands. */
export function createMt5HistoryTransport(bridge: ChartBridge): HistoryTransport {
  return {
    requestHistory: (request) => bridge.invoke('request_history', request),
    requestHistoryPage: (request) => bridge.invoke('request_history_page', request),
  };
}
