import { expect, test } from '@playwright/test';
import type { IChartApi, IPaneApi, Time } from 'lightweight-charts';
import type { IndicatorOwnPane, OwnPaneSource } from '../src/features/chart/engine/indicators/indicatorOwnPanes';
import { OwnPaneLayout, type OwnPanePlacement } from '../src/features/chart/engine/indicators/ownPaneLayout';

/** The panes the cases lay out: the price pane, which stays on top, and three indicators that hold their own. */
const PRICE_PANE_ID = 'price';
const RSI_INSTANCE_ID = 'rsi-1';
const MACD_INSTANCE_ID = 'macd-1';
const ATR_INSTANCE_ID = 'atr-1';

/** The factor the price pane starts on, which every saved height is measured against. */
const PRICE_PANE_FACTOR = 2;

/** The factor a pane no user ever resized keeps. */
const DEFAULT_OWN_PANE_FACTOR = 0.25;

/** The factor the price pane holds once the user drags its separator, and the default pane factor it asks for. */
const DRAGGED_PRICE_PANE_FACTOR = 1.6;
const DRAGGED_DEFAULT_OWN_PANE_FACTOR = 0.125 * DRAGGED_PRICE_PANE_FACTOR;

/** A saved height of one and a half price panes, and the factor it asks for at the price pane's factor. */
const RESIZED_HEIGHT = 1.5;
const RESIZED_FACTOR = RESIZED_HEIGHT * PRICE_PANE_FACTOR;

/** One pane held in the world's list, which decides its index; it counts its moves and its height writes. */
interface FakePane {
  readonly instanceId: string;
  stretchFactor: number;
  moveWrites: number;
  stretchFactorWrites: number;
  paneIndex(): number;
  moveTo(index: number): void;
  getStretchFactor(): number;
  setStretchFactor(factor: number): void;
}

/** A pane whose `moveTo` really moves it inside `panes`, the list the chart keeps its panes in. */
function fakePane(panes: FakePane[], instanceId: string): FakePane {
  const pane: FakePane = {
    instanceId,
    stretchFactor: 1,
    moveWrites: 0,
    stretchFactorWrites: 0,
    paneIndex: () => panes.indexOf(pane),
    moveTo: (index) => {
      panes.splice(panes.indexOf(pane), 1);
      panes.splice(index, 0, pane);
      pane.moveWrites += 1;
    },
    getStretchFactor: () => pane.stretchFactor,
    setStretchFactor: (factor) => {
      pane.stretchFactor = factor;
      pane.stretchFactorWrites += 1;
    },
  };
  return pane;
}

/** The price pane and one own pane per instance id, in the order the ids are given. */
class PaneWorld {
  readonly panes: FakePane[] = [];
  private readonly entries: IndicatorOwnPane[] = [];
  private readonly chart: IChartApi;

  constructor(instanceIds: readonly string[]) {
    const pricePane = fakePane(this.panes, PRICE_PANE_ID);
    pricePane.stretchFactor = PRICE_PANE_FACTOR;
    this.panes.push(pricePane);
    for (const instanceId of instanceIds) {
      const pane = fakePane(this.panes, instanceId);
      this.panes.push(pane);
      this.entries.push({ instanceId, pane: pane as unknown as IPaneApi<Time>, series: [], precision: null });
    }
    this.chart = { panes: () => this.panes as unknown as IPaneApi<Time>[] } as unknown as IChartApi;
  }

  layout(): OwnPaneLayout {
    const source: OwnPaneSource = { ownPanes: () => this.entries };
    return new OwnPaneLayout(this.chart, source);
  }

  paneOf(instanceId: string): FakePane {
    const pane = this.panes.find((candidate) => candidate.instanceId === instanceId);
    if (pane === undefined) {
      throw new Error(`the world holds no pane for ${instanceId}`);
    }
    return pane;
  }

  /** The instance ids of the own panes, top to bottom. */
  order(): string[] {
    return this.panes
      .filter((pane) => pane.instanceId !== PRICE_PANE_ID)
      .sort((left, right) => left.paneIndex() - right.paneIndex())
      .map((pane) => pane.instanceId);
  }

  /** How often each pane wrote its height, in the order the panes stand. */
  stretchFactorWrites(): number[] {
    return this.panes.map((pane) => pane.stretchFactorWrites);
  }
}

/** A placement that holds no height, for an indicator the user never resized. */
function placementOf(instanceId: string): OwnPanePlacement {
  return { instanceId };
}

test.describe('the own pane layout', () => {
  test('restores the saved order of the open panes', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID, MACD_INSTANCE_ID, ATR_INSTANCE_ID]);

    world.layout().set([placementOf(ATR_INSTANCE_ID), placementOf(RSI_INSTANCE_ID), placementOf(MACD_INSTANCE_ID)]);

    expect(world.order()).toEqual([ATR_INSTANCE_ID, RSI_INSTANCE_ID, MACD_INSTANCE_ID]);
  });

  test('stands a pane no placement lists last, in the order it has now', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID, MACD_INSTANCE_ID, ATR_INSTANCE_ID]);

    world.layout().set([placementOf(MACD_INSTANCE_ID)]);

    expect(world.order()).toEqual([MACD_INSTANCE_ID, RSI_INSTANCE_ID, ATR_INSTANCE_ID]);
  });

  test('leaves a pane already at its index where it stands', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID, MACD_INSTANCE_ID]);
    const rsi = world.paneOf(RSI_INSTANCE_ID);
    const macd = world.paneOf(MACD_INSTANCE_ID);

    world.layout().set([placementOf(RSI_INSTANCE_ID), placementOf(MACD_INSTANCE_ID)]);

    expect(rsi.moveWrites).toBe(0);
    expect(macd.moveWrites).toBe(0);
    expect(world.order()).toEqual([RSI_INSTANCE_ID, MACD_INSTANCE_ID]);
  });

  test('gives a changed height its factor against the price pane, and writes no unchanged one', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID, MACD_INSTANCE_ID]);
    const rsi = world.paneOf(RSI_INSTANCE_ID);
    const macd = world.paneOf(MACD_INSTANCE_ID);
    macd.stretchFactor = RESIZED_FACTOR;

    world.layout().set([
      { instanceId: RSI_INSTANCE_ID, paneHeight: RESIZED_HEIGHT },
      { instanceId: MACD_INSTANCE_ID, paneHeight: RESIZED_HEIGHT },
    ]);

    expect(rsi.getStretchFactor()).toBe(RESIZED_FACTOR);
    expect(rsi.stretchFactorWrites).toBe(1);
    expect(macd.getStretchFactor()).toBe(RESIZED_FACTOR);
    expect(macd.stretchFactorWrites).toBe(0);
  });

  test('gives a pane whose placement holds no height the default factor', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID]);
    const rsi = world.paneOf(RSI_INSTANCE_ID);

    world.layout().set([placementOf(RSI_INSTANCE_ID)]);

    expect(rsi.getStretchFactor()).toBe(DEFAULT_OWN_PANE_FACTOR);
    expect(rsi.stretchFactorWrites).toBe(1);
  });

  test('a pane never resized follows the factor the price pane has now', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID]);
    world.paneOf(PRICE_PANE_ID).stretchFactor = DRAGGED_PRICE_PANE_FACTOR;
    const rsi = world.paneOf(RSI_INSTANCE_ID);

    world.layout().set([placementOf(RSI_INSTANCE_ID)]);

    expect(rsi.stretchFactor).toBeCloseTo(DRAGGED_DEFAULT_OWN_PANE_FACTOR);
  });

  test('restores the order without writing any height', () => {
    const world = new PaneWorld([RSI_INSTANCE_ID, MACD_INSTANCE_ID]);
    const layout = world.layout();
    layout.set([placementOf(MACD_INSTANCE_ID), placementOf(RSI_INSTANCE_ID)]);
    const writes = world.stretchFactorWrites();

    layout.restoreOrder();

    expect(world.stretchFactorWrites()).toEqual(writes);
    expect(world.order()).toEqual([MACD_INSTANCE_ID, RSI_INSTANCE_ID]);
  });
});
