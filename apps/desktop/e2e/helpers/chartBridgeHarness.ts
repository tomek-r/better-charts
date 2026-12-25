import { createChartBridge } from '../../src/features/bridge/chartBridge';

/** One bridge under test: the payloads its listener heard, and its door to the bridge commands. */
export interface ChartBridgeRecorder {
  /** The payloads the bridge's single listener received, in the order the bridge delivered them. */
  readonly received: unknown[];
  /** Sends one command through the bridge, as the app's own chart domain does. */
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
}

/**
 * A bridge for `chartId` — unbound when it names no chart — listening to `eventName` and recording every
 * payload that reaches its listener, so a spec can push events and read what the bridge let through.
 */
export async function startChartBridgeRecorder(
  chartId: string | undefined,
  eventName: string,
): Promise<ChartBridgeRecorder> {
  const bridge = createChartBridge(chartId);
  const received: unknown[] = [];
  await bridge.listen<unknown>(eventName, (payload) => {
    received.push(payload);
  });
  return {
    received,
    invoke: (command, args) => bridge.invoke<unknown>(command, args),
  };
}
