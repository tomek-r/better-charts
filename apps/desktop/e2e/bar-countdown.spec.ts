import { test, expect, type Page } from '@playwright/test';
import {
  assembleGlyphRows,
  clearPriceAxisPaints,
  priceAxisPaints,
  recordPriceAxisText,
  type AxisPaint,
} from './helpers/canvasText';
import {
  eurusdFormingBar,
  eurusdQuote,
  gotoWithStub,
  pausePageClockAhead,
  pushEvent,
  STUB_NOW,
} from './helpers/tauriStub';
import { MS_PER_DAY } from '../src/shared/time/units';

const quote = (timeMs: number) => eurusdQuote(timeMs);
const candle = eurusdFormingBar;

type Paint = AxisPaint;

const COUNTDOWN_TEXT = /^\d{2}:\d{2}(:\d{2})?$/;

/**
 * The countdown is painted by the library on the price axis canvas, so the tests
 * observe the canvas itself (see `recordPriceAxisText`): every `fillText` on the
 * price-axis column is recorded with the frame's time. Tick labels are prices and
 * the time axis is a different canvas, so a `mm:ss` draw can only be the countdown.
 */
const axisPaints = priceAxisPaints;
const clearAxisPaints = clearPriceAxisPaints;
/** The Bid and Ask tags are glyph rows too; only the `mm:ss` row is the countdown. */
function assembleCountdowns(paints: Paint[]): Paint[] {
  return assembleGlyphRows(paints).filter((paint) => COUNTDOWN_TEXT.test(paint.text));
}
async function countdownPaints(page: Page): Promise<Paint[]> {
  return assembleCountdowns(await axisPaints(page));
}
/**
 * The newest painted axis frame: every draw of a frame stamps the same time, so
 * the text on screen right now is whatever that frame painted. Reading the last
 * countdown paint instead would keep reporting a tag that has since been erased.
 */
async function axisFrame(page: Page): Promise<Paint[]> {
  const paints = await axisPaints(page);
  if (paints.length === 0) {
    return [];
  }
  const last = Math.max(...paints.map((paint) => paint.at));
  return paints.filter((paint) => paint.at === last);
}
async function countdownText(page: Page): Promise<string> {
  const painted = assembleCountdowns(await axisFrame(page));
  return painted.length === 0 ? '' : painted[painted.length - 1].text;
}
/** Frames that painted no countdown: the tag was not on the axis in that frame. */
async function framesWithoutTag(page: Page): Promise<number[]> {
  const paints = await axisPaints(page);
  const withTag = new Set(assembleCountdowns(paints).map((paint) => paint.at));
  return [...new Set(paints.map((paint) => paint.at))].filter((at) => !withTag.has(at));
}
async function clockNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

async function start(page: Page, historyDelayMs = 0) {
  await recordPriceAxisText(page);
  await pausePageClockAhead(page);
  const errors = await gotoWithStub(page, { historyDelayMs });
  await page.clock.runFor(historyDelayMs + 100);
  await expect(page.getByLabel('Candle OHLC')).toContainText('EURUSD');
  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));
  await page.clock.runFor(50);
  return errors;
}
async function activate(page: Page, timeframe = 'M5', offset = 15_500) {
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe, candle });
  await pushEvent(page, 'quote-update', quote(STUB_NOW + offset - 1000));
  await pushEvent(page, 'quote-update', quote(STUB_NOW + offset));
  await page.clock.runFor(50);
  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));
  await page.clock.runFor(16);
}
/**
 * Reports EURUSD's market closed. The stub reports it open, which keeps the
 * countdown rolling, so a test of the closed-market grace and expiry closes it
 * with the stub's own connection identity first.
 */
async function closeMarket(page: Page) {
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    terminal: 'MetaTrader 5 (demo)',
    account: '50123456',
    server: 'Broker-Demo',
    marketSession: { symbol: 'EURUSD', isOpen: false, tradeMode: 4, serverTimeMs: STUB_NOW },
  });
  await page.clock.runFor(50);
}

test('price-axis countdown follows broker time, ignores repeated/old quotes and expires without rolling over', async ({
  page,
}, testInfo) => {
  const errors = await start(page);
  await closeMarket(page);
  expect(await countdownText(page)).toBe(''); // Historical last bar is already closed.
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle });
  await pushEvent(page, 'quote-update', quote(STUB_NOW));
  await pushEvent(page, 'quote-update', quote(STUB_NOW - 1000));
  await page.clock.runFor(50);
  expect(await countdownText(page)).toBe(''); // A cached first tick cannot start a countdown.
  await activate(page);
  expect(await countdownText(page)).toBe('04:45'); // Desktop clock is intentionally a different day.
  await expect(page.getByLabel('Candle OHLC')).not.toContainText('04:45');
  await page.screenshot({ path: testInfo.outputPath('bar-countdown.png') });
  await page.clock.runFor(1000);
  expect(await countdownText(page)).toBe('04:44');
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 15_500));
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 10_000));
  await page.clock.runFor(1000);
  expect(await countdownText(page)).toBe('04:43');
  await page.clock.setSystemTime(Date.now() - 400 * MS_PER_DAY); // The desktop clock jumps back more than a year.
  await page.clock.runFor(1000);
  expect(await countdownText(page)).toBe('04:42');
  // Expiry repaints the axis without the tag, rather than leaving it behind.
  await clearAxisPaints(page);
  await page.clock.fastForward(282_000);
  await page.clock.runFor(32);
  expect((await axisFrame(page)).length).toBeGreaterThan(0); // the axis repainted
  expect(await countdownText(page)).toBe(''); // without the tag
  await pushEvent(page, 'bar-update', {
    symbol: 'EURUSD',
    timeframe: 'M5',
    candle: { ...candle, timeMs: STUB_NOW + 300_000 },
  });
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 310_500));
  await page.clock.runFor(1000);
  expect(await countdownText(page)).toBe('04:49');
  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('the tag keeps constant digit cells while the digits change, so its width never moves', async ({ page }) => {
  await start(page);
  await activate(page);
  // 04:45 down to 04:30 takes digits through narrow and wide glyphs ("1" vs "8").
  const layouts = new Map<string, number[]>();
  for (let second = 0; second < 16; second += 1) {
    const text = await countdownText(page);
    const row = assembleGlyphRows(await axisFrame(page)).find((candidate) => COUNTDOWN_TEXT.test(candidate.text));
    layouts.set(text, row?.glyphXs ?? []);
    await page.clock.runFor(1000);
  }
  expect([...layouts.keys()]).toEqual(expect.arrayContaining(['04:45', '04:41', '04:38', '04:30']));
  const [reference, ...others] = [...layouts.values()];
  expect(reference).toHaveLength(5); // one glyph per character, each in its own cell
  for (const layout of others) {
    expect(layout).toEqual(reference);
  }
});

test('countdown flips on the broker second, not on a repeating interval', async ({ page }) => {
  await start(page);
  // The quote offset is 15_500 ms, so the broker clock is 500 ms into a second
  // when the tick is accepted, and the tag turns over 500 ms later. `start` and
  // `activate` advance the fake clock by 216 ms in total, so the first boundary
  // is 434 ms after `activate` returns and the next one is 1000 ms after that.
  await activate(page);
  expect(await countdownText(page)).toBe('04:45');
  const t0 = await clockNow(page);
  // Let frames the setup left pending paint, so from here on nothing but the
  // countdown's own wake-up invalidates the chart.
  await clearAxisPaints(page);
  await page.clock.runFor(100);
  await page.clock.runFor(300);
  expect(await countdownText(page)).toBe('04:45'); // 34 ms short of the boundary
  await page.clock.runFor(70); // past the boundary, without waiting out a whole interval
  await page.clock.runFor(32); // paint the chart the countdown invalidated
  const flip = (await countdownPaints(page)).filter((paint) => paint.text === '04:44');
  expect(flip).not.toHaveLength(0);
  const flipAt = Math.min(...flip.map((paint) => paint.at));
  expect(flipAt).toBeGreaterThanOrEqual(t0 + 434);
  expect(flipAt).toBeLessThanOrEqual(t0 + 434 + 48);
  await page.clock.runFor(700);
  expect(await countdownText(page)).toBe('04:44'); // unchanged mid-second
  await clearAxisPaints(page);
  await page.clock.runFor(800); // cross the next boundary
  await page.clock.runFor(32);
  const next = (await countdownPaints(page)).filter((paint) => paint.text === '04:43');
  expect(next).not.toHaveLength(0);
  // Measured from the first flip, not from t0: under load the setup can leave t0 a few ms off the clock the
  // quote was accepted on, while both flips land on the same frame grid one broker second apart.
  const nextAt = Math.min(...next.map((paint) => paint.at));
  expect(nextAt - flipAt).toBeGreaterThanOrEqual(1000);
  expect(nextAt - flipAt).toBeLessThanOrEqual(1000 + 32);
});

test('a hidden tab stops waking up and resyncs its tag when shown again', async ({ page }) => {
  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await start(page);
  await activate(page);
  expect(await countdownText(page)).toBe('04:45');
  await page.clock.runFor(100); // flush frames the setup left pending
  await setHidden(true);
  // Background tabs throttle and clamp timers; the countdown stops instead of
  // piling up wake-ups, so the axis is not repainted at all while hidden.
  await clearAxisPaints(page);
  await page.clock.runFor(2100);
  expect(await axisPaints(page)).toEqual([]);
  await setHidden(false);
  const shown = await clockNow(page);
  await page.clock.runFor(32);
  expect(await countdownText(page)).toBe('04:43'); // correct on return, not one tick later
  const resync = (await countdownPaints(page)).filter((paint) => paint.text === '04:43');
  expect(Math.min(...resync.map((paint) => paint.at))).toBeLessThanOrEqual(shown + 48);
});

test('timeframe loading hides the old timer and hourly/daily bars use hours', async ({ page }) => {
  await start(page, 500);
  await activate(page);
  expect(await countdownText(page)).toBe('04:45');
  await clearAxisPaints(page);
  await page.getByRole('button', { name: '4H', exact: true }).click();
  await page.clock.runFor(50);
  expect(await countdownText(page)).toBe('');
  await page.clock.runFor(500);
  await activate(page, 'H4', 20_000);
  expect(await countdownText(page)).toBe('03:59:40');
  await page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button', { name: '1D', exact: true }).click();
  await page.clock.runFor(550);
  await activate(page, 'D1', 30_000);
  expect(await countdownText(page)).toBe('23:59:30');
});

/** Advance the fake clock while keeping a live tick in step with it. */
async function feed(page: Page, t0: number, brokerOffset: number, ms: number) {
  const now = await clockNow(page);
  await pushEvent(page, 'quote-update', quote(STUB_NOW + brokerOffset + Math.round(now - t0)));
  await page.clock.runFor(ms);
}

test('the tag rolls into the next bar at a close with a live feed instead of going blank', async ({ page }) => {
  await start(page);
  // Begin within the last second rather than replaying almost five minutes
  // of timer callbacks just to reach the rollover under test.
  await activate(page, 'M5', 299_500);
  const t0 = await clockNow(page);
  // activate renders for 50 + 16 ms after accepting the final quote.
  const brokerOffset = 299_500 + 66;
  expect(await countdownText(page)).toBe('00:01');
  await clearAxisPaints(page);
  // Cross the close with ticks still arriving: MT5 confirms the new bar with
  // its first tick, which has not arrived yet, so the tag must roll over rather
  // than blink off for that gap.
  for (let step = 0; step < 12; step += 1) {
    await feed(page, t0, brokerOffset, 100);
  }
  expect(await countdownText(page)).toBe('05:00');
  expect(await framesWithoutTag(page)).toEqual([]);
});

test('an open market shows the countdown with only a cached tick', async ({ page }) => {
  await start(page);
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle });
  await pushEvent(page, 'quote-update', quote(STUB_NOW));
  await page.clock.runFor(50);
  expect(await countdownText(page)).toMatch(COUNTDOWN_TEXT);
});

test('an open market rolls past the close with no tick until it is reported closed', async ({ page }) => {
  await start(page);
  await activate(page);
  expect(await countdownText(page)).toBe('04:45');
  await page.clock.fastForward(290_000);
  await page.clock.runFor(32);
  expect(await countdownText(page)).toBe('04:55');
  await clearAxisPaints(page);
  await closeMarket(page);
  expect((await axisFrame(page)).length).toBeGreaterThan(0);
  expect(await countdownText(page)).toBe('');
});

test('an idle countdown wakes the axis about once a second, not once a frame', async ({ page }) => {
  await start(page);
  await activate(page);
  await page.clock.runFor(100);
  await clearAxisPaints(page);
  await page.clock.runFor(5000);
  const frames = new Set((await axisPaints(page)).map((paint) => paint.at));
  // Counting one second at a time repaints the axis and its overlay canvas, so
  // five seconds is about ten frames; a per-frame loop would be hundreds.
  expect(frames.size).toBeGreaterThanOrEqual(4); // it kept counting
  expect(frames.size).toBeLessThanOrEqual(14);
});

test('disconnection clears the quote clock and reconnect requires a fresh quote', async ({ page }) => {
  await start(page);
  await closeMarket(page);
  await activate(page);
  expect(await countdownText(page)).toBe('04:45');
  await pushEvent(page, 'bridge-status', { state: 'disconnected' });
  await clearAxisPaints(page);
  await page.clock.runFor(50);
  expect(await countdownText(page)).toBe('');
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    terminal: 'MT5 Demo',
    account: '50123456',
    server: 'Broker-Demo',
  });
  await page.clock.runFor(100);
  expect(await countdownText(page)).toBe('');
  await pushEvent(page, 'market-snapshot', { symbol: 'EURUSD', timeframe: 'M5', complete: true, candles: [candle] });
  await page.clock.runFor(50);
  expect(await countdownText(page)).toBe('');
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 24_000));
  await page.clock.runFor(50);
  expect(await countdownText(page)).toBe(''); // Reconnect's first tick can also be cached.
  await activate(page, 'M5', 25_000);
  expect(await countdownText(page)).toBe('04:35');
  await page.clock.runFor(1600);
  expect(await countdownText(page)).toMatch(/^04:3[34]$/);
});
