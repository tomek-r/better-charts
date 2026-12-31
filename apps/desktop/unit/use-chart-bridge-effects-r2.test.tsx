// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createBridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup, type BridgeStartup } from '../src/features/bridge/bridgeStartup';
import { useChartBridgeEffects } from '../src/features/bridge/useChartBridgeEffects';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { stubChartBridge } from './helpers/chartBridgeStub';
import { registerPerCaseTauriHost } from './helpers/tauriHost';

/** The chart's own state reads the host has not answered yet. */
const PENDING_READ_COMMANDS = new Set(['get_market_snapshot', 'get_quote_snapshot']);

interface PendingReadBridge {
  readonly chartBridge: ChartBridge;
  readonly commands: string[];
}

/** A chart bridge whose chart state read never answers, so its startup join keeps waiting on it. */
function createPendingReadBridge(): PendingReadBridge {
  const commands: string[] = [];
  const chartBridge = stubChartBridge({
    invoke<Answer>(command: string): Promise<Answer> {
      commands.push(command);
      if (PENDING_READ_COMMANDS.has(command)) {
        return new Promise<Answer>(() => undefined);
      }
      return Promise.resolve(null as unknown as Answer);
    },
  });
  return { chartBridge, commands };
}

/** Lets every promise reaction already queued run. */
async function settleMicrotasks(): Promise<void> {
  for (let turn = 0; turn < 32; turn += 1) {
    await Promise.resolve();
  }
}

interface JoinedReadsWatch {
  joined: boolean;
}

/** Watches whether every read the startup joined has answered. */
function watchJoinedReads(startup: BridgeStartup): JoinedReadsWatch {
  const watch: JoinedReadsWatch = { joined: false };
  void startup.joinedReads().then(() => {
    watch.joined = true;
  });
  return watch;
}

/** Each case runs against a host of its own; the effects reach the host through the stub chart bridge only. */
registerPerCaseTauriHost();

test('unmounting before the chart state arrives leaves the startup join, so joined reads settle', async () => {
  const startup = createBridgeStartup();
  startup.settle(true);
  const { chartBridge, commands } = createPendingReadBridge();
  const workspace = createChartWorkspace();
  const session = createBridgeSession({ shared: { stores: createSharedBridgeStores(), startup }, workspace });
  const hook = renderHook(() =>
    useChartBridgeEffects(session, {
      chart: workspace.chart,
      adapterRef: workspace.adapterRef,
      chartBridge,
      startup,
    }),
  );
  await settleMicrotasks();
  expect(commands).toStrictEqual(['get_market_snapshot', 'get_quote_snapshot']);

  const whileMounted = watchJoinedReads(startup);
  await settleMicrotasks();
  expect(whileMounted.joined).toBe(false);

  hook.unmount();

  const afterUnmount = watchJoinedReads(startup);
  await settleMicrotasks();
  expect(afterUnmount.joined).toBe(true);
});
