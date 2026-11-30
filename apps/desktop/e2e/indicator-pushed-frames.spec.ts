import { expect, test } from '@playwright/test';
import { IndicatorRuntime } from '../src/features/chart/engine/indicators/indicatorRuntime';

/** Definition the tests attach; its indicator is the one that hands over frames later. */
const DEFINITION_ID = 'pushed';

/** Instance the tests attach under; the runtime keys everything by instance. */
const INSTANCE_ID = 'pushed-instance';

/** Bars an older page adds in the tests that exercise the older-page path. */
const OLDER_PAGE_BARS = 5;

/** A layer call recorded by the fake layer, as `[method, instanceId, value]`. */
type LayerCall = [method: string, instanceId: string, value: number | boolean];

/** A one-plot frame the tests hand to the outlet; the fake layer only reads its plot count. */
type PushedFrame = {
  readonly plots: readonly { readonly line: readonly number[] }[];
  readonly bars: readonly unknown[];
};

/** The two kinds of frame an attached indicator can hand over. */
type PushedFrameKind = 'showFrame' | 'updateFrame';

/** The handover surface the indicator receives, as the tests drive it. */
type IndicatorOutlet = {
  showFrame(frame: PushedFrame): void;
  updateFrame(frame: PushedFrame): void;
  readonly priceSeries: unknown;
};

/** Builds a real `IndicatorRuntime` over a fake layer and an indicator that keeps every outlet it is handed. */
function createPushedFramesHarness() {
  /** Stands in for `ISeriesApi<'Candlestick'>`: the tests only compare its identity. */
  const priceSeries = { priceScale: () => ({ applyOptions: () => undefined }) };
  const emptyFrame = { plots: [], bars: [] };
  const layerCalls: LayerCall[] = [];
  const hiddenCalls: boolean[] = [];
  const indicatorCalls: string[] = [];
  const outlets: IndicatorOutlet[] = [];
  let changedCount = 0;

  const layer = {
    show: (instanceId: string, frame: { plots: readonly unknown[] }) => {
      layerCalls.push(['show', instanceId, frame.plots.length]);
    },
    update: (instanceId: string, frame: { plots: readonly unknown[] }) => {
      layerCalls.push(['update', instanceId, frame.plots.length]);
    },
    remove: (instanceId: string) => {
      layerCalls.push(['remove', instanceId, 0]);
    },
    setHidden: (instanceId: string, hidden: boolean) => {
      layerCalls.push(['setHidden', instanceId, hidden]);
    },
  };

  const indicatorClass = class {
    load(): unknown {
      indicatorCalls.push('load');
      return emptyFrame;
    }
    update(): unknown {
      return emptyFrame;
    }
    connect(outlet: IndicatorOutlet): void {
      outlets.push(outlet);
    }
    setHidden(hidden: boolean): void {
      hiddenCalls.push(hidden);
    }
    historyReplaced(): void {
      indicatorCalls.push('historyReplaced');
    }
  };

  const runtime = new IndicatorRuntime(
    layer as unknown as ConstructorParameters<typeof IndicatorRuntime>[0],
    [{ id: DEFINITION_ID, pane: 'overlay', indicatorClass }] as unknown as ConstructorParameters<
      typeof IndicatorRuntime
    >[1],
    () => [],
    () => 'M1',
    () => {
      changedCount += 1;
    },
    priceSeries as unknown as ConstructorParameters<typeof IndicatorRuntime>[5],
  );

  const seam = runtime as unknown as {
    attach(instanceId: string, definitionId: string, stored: Readonly<Record<string, never>>): boolean;
    detach(instanceId: string): void;
    setHidden(instanceId: string, hidden: boolean): void;
    historyReplaced(): void;
    olderBarsAdded(added: number): number;
  };

  const attach = (instanceId = INSTANCE_ID) => {
    seam.attach(instanceId, DEFINITION_ID, {});
  };
  attach();

  return {
    layerCalls,
    hiddenCalls,
    indicatorCalls,
    outlets,
    sentinel: priceSeries,
    changedCount: () => changedCount,
    attach,
    detach: (instanceId = INSTANCE_ID) => seam.detach(instanceId),
    setHidden: (hidden: boolean, instanceId = INSTANCE_ID) => seam.setHidden(instanceId, hidden),
    historyReplaced: () => seam.historyReplaced(),
    olderBarsAdded: (added: number) => seam.olderBarsAdded(added),
    pushFrame: (kind: PushedFrameKind, outletIndex = 0) => {
      const frame: PushedFrame = { plots: [{ line: [1] }], bars: [] };
      outlets[outletIndex][kind](frame);
    },
    indicatorCallsAfter: (action: () => void) => {
      indicatorCalls.length = 0;
      action();
      return [...indicatorCalls];
    },
  };
}

/** A layer call the fake layer is expected to record for the test instance. */
function expectedLayerCall(method: 'show' | 'update' | 'setHidden', value: number | boolean): LayerCall {
  return [method, INSTANCE_ID, value];
}

test('an indicator with an outlet pushes a whole frame and a live frame', () => {
  const harness = createPushedFramesHarness();
  harness.pushFrame('showFrame');
  harness.pushFrame('updateFrame');

  const [, ...pushedCalls] = harness.layerCalls;
  expect(pushedCalls).toEqual([expectedLayerCall('show', 1), expectedLayerCall('update', 1)]);
  // One change for the attach, then one per frame handed over.
  expect(harness.changedCount()).toBe(3);
});

test('the outlet hands over the price series', () => {
  const harness = createPushedFramesHarness();
  expect(harness.outlets[0].priceSeries === harness.sentinel).toBe(true);
});

test('a frame pushed after detach draws nothing', () => {
  const harness = createPushedFramesHarness();
  harness.detach();
  const callsBeforePushing = [...harness.layerCalls];

  harness.pushFrame('showFrame');
  harness.pushFrame('updateFrame');

  expect(callsBeforePushing.map(([method]) => method)).toContain('remove');
  expect(harness.layerCalls).toEqual(callsBeforePushing);
});

test('a frame pushed by a replaced instance draws nothing', () => {
  const harness = createPushedFramesHarness();
  harness.attach();
  const callsBeforePushing = [...harness.layerCalls];

  harness.pushFrame('showFrame');
  harness.pushFrame('updateFrame');

  expect(harness.outlets.length).toBe(2);
  expect(harness.layerCalls).toEqual(callsBeforePushing);
});

test('a hidden indicator stays hidden after a pushed frame', () => {
  const harness = createPushedFramesHarness();
  harness.setHidden(true);
  harness.pushFrame('showFrame');

  expect(harness.layerCalls).toEqual([
    expectedLayerCall('show', 0),
    expectedLayerCall('setHidden', true),
    expectedLayerCall('show', 1),
    expectedLayerCall('setHidden', true),
  ]);
});

test('hiding is forwarded to the indicator', () => {
  const harness = createPushedFramesHarness();
  harness.setHidden(true);
  harness.setHidden(false);

  expect(harness.hiddenCalls).toEqual([true, false]);
});

test('a new history tells the indicator before it loads again', () => {
  const harness = createPushedFramesHarness();
  expect(harness.indicatorCallsAfter(() => harness.historyReplaced())).toEqual(['historyReplaced', 'load']);
});

test('an older page loads the indicator again without telling it the history was replaced', () => {
  const harness = createPushedFramesHarness();
  expect(harness.indicatorCallsAfter(() => harness.olderBarsAdded(OLDER_PAGE_BARS))).toEqual(['load']);
});

test('an empty older page neither loads nor tells the indicator anything', () => {
  const harness = createPushedFramesHarness();
  expect(harness.indicatorCallsAfter(() => harness.olderBarsAdded(0))).toEqual([]);
});
