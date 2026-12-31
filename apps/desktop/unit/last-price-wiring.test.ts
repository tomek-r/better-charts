import { describe, expect, it } from 'vitest';
import type { PriceLineController } from '../src/features/chart/engine/quotes/priceLineController';
import type { ChartLiveBars } from '../src/features/chart/engine/surface/chartLiveBars';
import { ChartScalesPresenter } from '../src/features/chart/engine/surface/chartScalesPresenter';
import {
  defaultChartScalesAppearance,
  type ChartScalesAppearance,
} from '../src/features/chart/engine/surface/chartScalesAppearance';
import { createHiddenChartUpdates } from '../src/features/chart/engine/surface/hiddenChartUpdates';

type ScalesTargets = ConstructorParameters<typeof ChartScalesPresenter>[0];
type BidAskCall = readonly [ask: number | undefined, bid: number | undefined, last: number | undefined];

const LAST_PRICE_STATE = { lineVisible: true, labelVisible: true, color: '#ff5252' };

function createLiveBars(): ChartLiveBars {
  return { update: () => undefined } as unknown as ChartLiveBars;
}

function createBidAskRecorder(): { priceLines: PriceLineController; calls: BidAskCall[] } {
  const calls: BidAskCall[] = [];
  const priceLines = {
    setBidAsk: (ask?: number, bid?: number, last?: number): boolean => {
      calls.push([ask, bid, last]);
      return false;
    },
  } as unknown as PriceLineController;
  return { priceLines, calls };
}

interface PresenterDoubles {
  readonly presenter: ChartScalesPresenter;
  readonly calls: string[];
  readonly lastPriceAppearances: Array<ChartScalesAppearance['lastPrice']>;
}

function createScalesPresenterDoubles(): PresenterDoubles {
  const calls: string[] = [];
  const lastPriceAppearances: Array<ChartScalesAppearance['lastPrice']> = [];
  const targets = {
    priceScale: {
      setScaleModeButtons: () => undefined,
      setScaleShape: () => undefined,
      scaleModeButtons: () => false,
      scaleShape: () => ({ invertScale: false, logarithmic: false }),
    },
    countdown: {
      setShown: () => undefined,
      shown: () => false,
      sync: () => {
        calls.push('countdown.sync');
      },
    },
    quotes: {
      setBidAskAppearance: () => undefined,
      bidAskState: () => ({}),
      sync: () => undefined,
      setLastPriceAppearance: (appearance: ChartScalesAppearance['lastPrice']) => {
        calls.push('quotes.setLastPriceAppearance');
        lastPriceAppearances.push(appearance);
      },
      lastPriceState: () => LAST_PRICE_STATE,
      setCandlesFollowLast: (follows: boolean) => {
        calls.push(`quotes.setCandlesFollowLast:${follows}`);
      },
    },
    tags: {
      applyOptions: () => undefined,
      symbolNameLabel: () => false,
    },
    timeLabels: {
      setLabels: () => undefined,
      labels: () => ({}),
    },
    isDisposed: () => false,
  } as unknown as ScalesTargets;
  return { presenter: new ChartScalesPresenter(targets), calls, lastPriceAppearances };
}

describe('quote last price wiring', () => {
  it('passes a visible quote last price to the price lines and skips the countdown when unchanged', () => {
    const { priceLines, calls: bidAskCalls } = createBidAskRecorder();
    let countdownSyncs = 0;
    const updates = createHiddenChartUpdates(createLiveBars(), priceLines, {
      syncCountdown: () => {
        countdownSyncs += 1;
      },
    } as unknown as ChartScalesPresenter);

    updates.quote({ ask: 1.1, bid: 1, last: 1.05, clockMoved: false });

    expect(bidAskCalls).toEqual([[1.1, 1, 1.05]]);
    expect(countdownSyncs).toBe(0);
  });

  it('keeps the newest held quote last price until the hidden tab returns', () => {
    const { priceLines, calls: bidAskCalls } = createBidAskRecorder();
    const updates = createHiddenChartUpdates(createLiveBars(), priceLines, {
      syncCountdown: () => undefined,
    } as unknown as ChartScalesPresenter);

    updates.setVisible(false);
    updates.quote({ ask: 1.1, bid: 1, last: 1.05, clockMoved: false });
    updates.quote({ ask: 1.3, bid: 1.2, last: 1.25, clockMoved: false });
    expect(bidAskCalls).toEqual([]);

    updates.setVisible(true);

    expect(bidAskCalls).toEqual([[1.3, 1.2, 1.25]]);
  });
});

describe('ChartScalesPresenter last price wiring', () => {
  it('tells the price lines to follow the last price before syncing the countdown', () => {
    const doubles = createScalesPresenterDoubles();

    doubles.presenter.setCandlesFollowLast(true);

    expect(doubles.calls).toEqual(['quotes.setCandlesFollowLast:true', 'countdown.sync']);
  });

  it('applies the appearance last price to the price lines before syncing the countdown', () => {
    const doubles = createScalesPresenterDoubles();
    const appearance = defaultChartScalesAppearance();

    doubles.presenter.applyAppearance(appearance);

    expect(doubles.lastPriceAppearances).toEqual([appearance.lastPrice]);
    expect(doubles.calls).toEqual(['quotes.setLastPriceAppearance', 'countdown.sync']);
  });

  it('reports the last price state the price lines draw', () => {
    const doubles = createScalesPresenterDoubles();

    expect(doubles.presenter.drawnState().lastPrice).toEqual(LAST_PRICE_STATE);
  });
});
