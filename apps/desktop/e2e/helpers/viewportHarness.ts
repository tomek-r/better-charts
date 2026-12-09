import { expect, type Page } from '@playwright/test';
import { gotoWithStub, STUB_M5_INTERVAL_MS, stubInvocations, windowCandles, type TauriStubOptions } from './tauriStub';

/**
 * Bars in the window every viewport spec loads: enough for the helper points, the
 * drawer transition and a prepended page to behave as they do on real history,
 * which the ten-bar default cannot show.
 */
export const VIEWPORT_WINDOW_BARS = 300;

const INTERVAL_SECONDS = STUB_M5_INTERVAL_MS / 1000;

/** The four prices of a live candle a spec sends. */
export interface LiveBarPrices {
  open: string;
  high: string;
  low: string;
  close: string;
}

/**
 * The candle `emitLiveBars` sends unless a spec needs prices it can tell apart
 * from the loaded window's, whose bars all close at `LIVE_BAR_PRICES.close`.
 */
export const LIVE_BAR_PRICES: LiveBarPrices = {
  open: '1.0850',
  high: '1.0860',
  low: '1.0840',
  close: '1.0855',
};

/**
 * Loads an EURUSD M5 window and waits for the startup sequence to finish. The app
 * replaces the history more than once (the cached snapshot, then the answer to its
 * own history request), and each replacement re-frames the view, so a spec must not
 * touch the viewport before the last one has landed.
 */
export async function loadViewportWindow(
  page: Page,
  options: { bars?: number; stub?: TauriStubOptions } = {},
): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const candles = windowCandles(options.bars ?? VIEWPORT_WINDOW_BARS);
  const collected = await gotoWithStub(page, {
    historyByTimeframe: { M5: candles },
    ...options.stub,
    responses: {
      get_market_snapshot: { symbol: 'EURUSD', timeframe: 'M5', complete: true, candles },
      ...options.stub?.responses,
    },
  });
  // React runs the startup effect twice in development, so a replacement count
  // cannot say when the app's own history request was answered. The stub answers
  // it a task after the invoke; waiting for that invoke and then for the count to
  // hold still outlasts it.
  await expect
    .poll(async () => (await stubInvocations(page)).some((call) => call.cmd === 'request_history'))
    .toBe(true);
  let previous = -1;
  await expect
    .poll(async () => {
      const current = await countChanges(page, 'replaceHistory');
      const settled = current === previous;
      previous = current;
      await page.waitForTimeout(100);
      return settled;
    })
    .toBe(true);
  return collected;
}

export function countChanges(page: Page, caller: string): Promise<number> {
  return page.evaluate(
    (name) => window.__chartTest?.viewportChanges().filter((change) => change.caller === name).length ?? 0,
    caller,
  );
}

/**
 * Where the pane's right edge sits relative to the newest bar, in bar slots:
 * positive means empty space right of the newest candle, negative that the newest
 * candle is off screen. `from` and `lastIndex` let a spec test visibility too.
 */
export async function newestBarPlacement(page: Page): Promise<{ slots: number; from: number; lastIndex: number }> {
  return page.evaluate(() => {
    const chart = window.__chartTest!;
    const range = chart.visibleRange();
    const lastIndex = chart.data().length - 1;
    if (!range) {
      throw new Error('Chart has no visible range');
    }
    return { slots: range.to - lastIndex, from: range.from, lastIndex };
  });
}

/**
 * Delivers a bar opening `slotsAhead` intervals after the chart's newest one, as the
 * live feed does, without waiting for the chart to draw it. Returns its open time in
 * seconds.
 */
export function emitLiveBar(page: Page, slotsAhead = 1): Promise<number> {
  return emitLiveBars(page, [slotsAhead]);
}

/**
 * Delivers one bar per entry of `gaps` in a single task, each opening that many
 * intervals after the previous one (the first after the chart's newest), so the app
 * flushes them together as it does after a stalled frame. Every bar carries `prices`.
 * Returns the last open time in seconds.
 */
export async function emitLiveBars(
  page: Page,
  gaps: number[],
  prices: LiveBarPrices = LIVE_BAR_PRICES,
): Promise<number> {
  return page.evaluate(
    ({ steps, intervalSeconds, candlePrices }) => {
      const stub = (window as unknown as { __E2E_TAURI_STUB__: { emit(name: string, body: unknown): void } })
        .__E2E_TAURI_STUB__;
      let time = window.__chartTest!.data().at(-1)!.time;
      for (const step of steps) {
        time += step * intervalSeconds;
        stub.emit('bar-update', {
          symbol: 'EURUSD',
          timeframe: 'M5',
          candle: {
            timeMs: time * 1000,
            ...candlePrices,
            tickVolume: 10,
            spread: 2,
            realVolume: 0,
          },
        });
      }
      return time;
    },
    { steps: gaps, intervalSeconds: INTERVAL_SECONDS, candlePrices: prices },
  );
}

/** Delivers live bars (see `emitLiveBars`) and waits until the chart has drawn the last. */
export async function pushLiveBars(page: Page, gaps: number[]): Promise<void> {
  const time = await emitLiveBars(page, gaps);
  await expect.poll(() => page.evaluate(() => window.__chartTest!.data().at(-1)!.time)).toBe(time);
}

/** Lets two frames pass, so every write the app queued for the next paint has landed. */
export async function waitForPaint(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
  );
}

/** Moves the view like a pan, after the app's own queued writes have landed so they cannot undo it. */
export async function shiftView(page: Page, bars: number): Promise<void> {
  await waitForPaint(page);
  await page.evaluate((shift) => {
    const chart = window.__chartTest!;
    const range = chart.visibleRange()!;
    chart.scrollToRange({ from: range.from + shift, to: range.to + shift });
  }, bars);
  await waitForPaint(page);
}

/** Delivers a live bar and waits until the chart has drawn it. */
export function pushLiveBar(page: Page, slotsAhead = 1): Promise<void> {
  return pushLiveBars(page, [slotsAhead]);
}
