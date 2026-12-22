import { expect, test, type Page } from '@playwright/test';
import { barStyleAppearanceOf } from '../src/features/chart/chartSettings/barStyleAppearanceSetting';
import { CHART_TYPE_STYLES, type ChartTypeStyle } from '../src/features/chart/engine/barStyle/chartTypeAppearance';
import { ChartTypeBarSource } from '../src/features/chart/engine/bars/chartTypeBars';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { Candle } from '../src/shared/bridge/types';
import {
  barsBeforePane,
  EMA_RANGE_FEED,
  openRangeChart,
  RANGE_INTERVAL,
  SHORT_OPENING_BARS,
  waitForOpeningFill,
} from './helpers/rangeChart';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { chartBars, invocationsOf } from './helpers/tickChartPage';

/** How many range bars one stub brick covers: a range bar that turns back draws no brick of its own. */
const RANGE_BARS_PER_BRICK = 3;
/** The most bricks a full pane may hold before its left edge: the last chunk, never the whole history. */
const MOST_BRICKS_BEFORE_PANE = 120;
/** Long enough for a runaway fill to ask again, since one ask takes a few frames. */
const SETTLE_MS = 500;

/** How the page answers the bricks of a range chart. */
interface BrickAnswers {
  /** How long one answer takes. */
  readonly answerDelayMs?: number;
  /** The range bars it needs before it draws the first brick. */
  readonly barsBeforeFirstBrick?: number;
  /** Whether MT5's ticks change the newest range bar every 100 ms. */
  readonly liveTicks?: boolean;
}

/** Answers the chart type command as `answers` says, from the moment the range interval is shown. */
async function answerRangeBricks(page: Page, answers: BrickAnswers): Promise<void> {
  const { answerDelayMs = 0, barsBeforeFirstBrick = 0, liveTicks = false } = answers;
  await page.addInitScript(
    (options) => {
      interface WireBar {
        timeMs: number;
        open: string;
        high: string;
        low: string;
        close: string;
        tickVolume: number;
      }
      interface Internals {
        invoke: (command: string, args?: { candles?: WireBar[] }) => Promise<unknown>;
      }
      let internals: Internals | undefined;
      let rangeShown = false;
      let newest: WireBar | undefined;
      const answerBricks = async (candles: WireBar[]) => {
        if (rangeShown) {
          newest = candles[candles.length - 1];
          await new Promise((resolve) => setTimeout(resolve, options.answerDelayMs));
        }
        if (rangeShown && candles.length < options.barsBeforeFirstBrick) {
          return [];
        }
        return candles
          .filter((_, index) => !rangeShown || index % options.barsPerBrick === 0)
          .map(({ timeMs, open, high, low, close }) => ({ timeMs, open, high, low, close, volume: '1' }));
      };
      Object.defineProperty(window, '__TAURI_INTERNALS__', {
        configurable: true,
        get: () => internals,
        set: (installed: Internals) => {
          const answer = installed.invoke;
          installed.invoke = (command, args) => {
            rangeShown ||= command === 'show_chart_tick_bars';
            const candles = command === 'compute_chart_type_bars' ? args?.candles : undefined;
            return candles === undefined ? answer(command, args) : answerBricks(candles);
          };
          internals = installed;
        },
      });
      if (!options.liveTicks) {
        return;
      }
      let liveTickCount = 0;
      setInterval(() => {
        if (newest === undefined) {
          return;
        }
        liveTickCount += 1;
        const { timeMs, open, high, low, close, tickVolume } = newest;
        const bar = { timeMs, open, high, low, close, tickVolume: tickVolume + liveTickCount };
        const stub = (window as unknown as { __E2E_TAURI_STUB__: { emit: (event: string, draw: unknown) => void } })
          .__E2E_TAURI_STUB__;
        stub.emit('chart-tick-bars', {
          symbol: 'EURUSD',
          interval: options.interval,
          phase: 'live',
          more: true,
          bars: [bar],
        });
      }, 100);
    },
    {
      answerDelayMs,
      barsBeforeFirstBrick,
      liveTicks,
      barsPerBrick: RANGE_BARS_PER_BRICK,
      interval: RANGE_INTERVAL,
    },
  );
}

/** Opens a range chart on `style` whose opening is too short for the pane, so the load has to fill the rest. */
async function openShortRangeChart(page: Page, answers: BrickAnswers, style: ChartTypeStyle = 'renko'): Promise<void> {
  await answerRangeBricks(page, answers);
  await openRangeChart(page, EMA_RANGE_FEED, {
    openingBarsCap: SHORT_OPENING_BARS,
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: style } },
  });
}

/** How many times the chart asked the host for older bars. */
async function olderAsks(page: Page): Promise<number> {
  return (await invocationsOf(page, 'request_older_chart_tick_bars')).length;
}

test('a Renko range chart stops reading older ticks once its pane is full', async ({ page }) => {
  await openShortRangeChart(page, { answerDelayMs: 50 });
  await waitForOpeningFill(page);
  await page.waitForTimeout(SETTLE_MS);

  const asks = await olderAsks(page);
  expect(await barsBeforePane(page)).toBeLessThanOrEqual(MOST_BRICKS_BEFORE_PANE);
  await page.waitForTimeout(SETTLE_MS);
  expect(await olderAsks(page)).toBe(asks);
});

for (const style of CHART_TYPE_STYLES) {
  test(`live ticks never keep the ${style} bars of a slow answer off the chart`, async ({ page }) => {
    await openShortRangeChart(page, { answerDelayMs: 600, liveTicks: true }, style);

    await expect.poll(async () => (await chartBars(page)).length).toBeGreaterThan(SHORT_OPENING_BARS);
  });
}

test('a Renko range chart reads older ticks until its first brick forms', async ({ page }) => {
  await openShortRangeChart(page, { barsBeforeFirstBrick: 150 });

  await waitForOpeningFill(page);
  expect((await chartBars(page)).length).toBeGreaterThan(0);
});

test('missing bricks count as the base bars that draw them', async () => {
  const candles = Array.from({ length: 90 }, (_, index): Candle => {
    const price = '1.1';
    return {
      timeMs: index * 1000,
      open: price,
      high: price,
      low: price,
      close: price,
      tickVolume: 1,
      spread: 0,
      realVolume: 0,
    };
  });
  const source = new ChartTypeBarSource({
    port: { transform: (base) => Promise.resolve(base.filter((_, index) => index % RANGE_BARS_PER_BRICK === 0)) },
    sink: { replace: () => undefined, writeLastBar: () => undefined, historyEnded: () => undefined },
  });
  source.setAppearance(barStyleAppearanceOf('renko', {}));
  source.replace(candles, { viewportMode: HistoryViewportMode.Reset });

  await new Promise<void>((resolve) => {
    source.afterBarsDrawn(resolve);
  });

  expect(source.baseBarsFor(10)).toBe(30);
});
