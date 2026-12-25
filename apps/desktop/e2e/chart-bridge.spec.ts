import { expect, test, type Page } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';
import { pushEvent, stubInvocations } from './helpers/tauriStub';

/**
 * One chart's bridge: a bound bridge hears its own chart's events and every event naming no chart,
 * an unbound one hears every chart, and every command a bound bridge sends carries its chart id.
 */

/** The one event the bridges under test listen to. */
const PROBE_EVENT = 'chart-bridge-probe';
/** The command a bridge under test sends; scripted so the stub answers it and records its arguments. */
const PROBE_COMMAND = 'chart_bridge_probe';
/** The arguments the probe command carries, so a bound bridge's chart id stands beside them. */
const PROBE_ARGS = { symbol: 'EURUSD', bars: 3 };
/** What the page keeps the recorders of one test under. */
const KEPT = 'chartBridgeRecorders';

/** Makes the stub answer the probe command, so only the arguments a bridge sends are observed. */
const probeStub = { responses: { [PROBE_COMMAND]: null } };

/** One bridge to start in the page: the name it is read by, and the chart it is bound to. */
interface BridgeSpec {
  name: string;
  chartId?: string;
}

/** One recorder as the harness hands it out: what its bridge heard, and its door to the commands. */
interface PageRecorder {
  received: unknown[];
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
}

/** The recorders one test started, by name, as the page keeps them. */
type KeptRecorders = Record<string, PageRecorder>;

/** Starts one bridge per spec, each listening to the probe event, and keeps them for the rest of the test. */
async function startBridges(page: Page, specs: BridgeSpec[]): Promise<void> {
  await page.evaluate(
    async ({ eventName, keptKey, bridgeSpecs }) => {
      const { startChartBridgeRecorder } = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartBridge();
      const kept: KeptRecorders = {};
      for (const spec of bridgeSpecs) {
        kept[spec.name] = await startChartBridgeRecorder(spec.chartId, eventName);
      }
      (globalThis as unknown as Record<string, KeptRecorders>)[keptKey] = kept;
    },
    { eventName: PROBE_EVENT, keptKey: KEPT, bridgeSpecs: specs },
  );
}

/** The payloads the bridge kept under `name` has heard so far. */
async function heard(page: Page, name: string): Promise<unknown[]> {
  return page.evaluate(
    ({ keptKey, recorderName }) =>
      (globalThis as unknown as Record<string, KeptRecorders>)[keptKey][recorderName].received,
    { keptKey: KEPT, recorderName: name },
  );
}

/** Sends the probe command through the bridge kept under `name`. */
async function sendProbe(page: Page, name: string, args: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ keptKey, recorderName, command, commandArgs }) => {
      const kept = (globalThis as unknown as Record<string, KeptRecorders>)[keptKey];
      await kept[recorderName].invoke(command, commandArgs);
    },
    { keptKey: KEPT, recorderName: name, command: PROBE_COMMAND, commandArgs: args },
  );
}

/** The arguments of every probe command the stub recorded, oldest first. */
async function probeArguments(page: Page): Promise<Record<string, unknown>[]> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === PROBE_COMMAND).map((entry) => entry.args);
}

test('a bound bridge hears its own chart and one naming no chart, and drops another chart', async ({ page }) => {
  await gotoHarness(page, probeStub);
  await startBridges(page, [{ name: 'bound', chartId: 'chart-a' }]);

  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-a', tag: 'own' });
  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-b', tag: 'other' });
  await pushEvent(page, PROBE_EVENT, { tag: 'no-chart' });

  expect(await heard(page, 'bound')).toEqual([{ chartId: 'chart-a', tag: 'own' }, { tag: 'no-chart' }]);
});

test('two bridges bound to different charts on one event each hear only their own', async ({ page }) => {
  await gotoHarness(page, probeStub);
  await startBridges(page, [
    { name: 'first', chartId: 'chart-a' },
    { name: 'second', chartId: 'chart-b' },
  ]);

  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-a', tag: 'a' });
  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-b', tag: 'b' });

  expect(await heard(page, 'first')).toEqual([{ chartId: 'chart-a', tag: 'a' }]);
  expect(await heard(page, 'second')).toEqual([{ chartId: 'chart-b', tag: 'b' }]);
});

test('an unbound bridge hears every chart', async ({ page }) => {
  await gotoHarness(page, probeStub);
  await startBridges(page, [{ name: 'unbound' }]);

  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-a', tag: 'a' });
  await pushEvent(page, PROBE_EVENT, { chartId: 'chart-b', tag: 'b' });
  await pushEvent(page, PROBE_EVENT, { tag: 'no-chart' });

  expect(await heard(page, 'unbound')).toEqual([
    { chartId: 'chart-a', tag: 'a' },
    { chartId: 'chart-b', tag: 'b' },
    { tag: 'no-chart' },
  ]);
});

test('a bound bridge sends its chart id beside the arguments a command carries', async ({ page }) => {
  await gotoHarness(page, probeStub);
  await startBridges(page, [{ name: 'bound', chartId: 'chart-a' }]);

  await sendProbe(page, 'bound', PROBE_ARGS);

  expect(await probeArguments(page)).toEqual([{ ...PROBE_ARGS, chartId: 'chart-a' }]);
});

test('an unbound bridge sends the arguments with no chart id', async ({ page }) => {
  await gotoHarness(page, probeStub);
  await startBridges(page, [{ name: 'unbound' }]);

  await sendProbe(page, 'unbound', PROBE_ARGS);

  const [args] = await probeArguments(page);
  expect(args).toEqual(PROBE_ARGS);
  expect(args).not.toHaveProperty('chartId');
});
