import { expect, type Locator, type Page } from '@playwright/test';
import type { IndicatorTick } from '../../src/shared/bridge/types';
import { assembleGlyphRows, priceAxisPaints } from './canvasText';
import { openChart } from './openChart';
import { STUB_NOW, eurusdFormingBar, eurusdQuote, pushEvent, stubInvocations, type RecordedInvoke } from './tauriStub';

/**
 * The page's side of a tick-built chart, shared by the specs that read the host's ticks: the interval the
 * selector offers and the chart draws, the bars it drew, and the commands the app sent the host.
 */

/** A price-axis tag that counts down the forming bar's time, which a tick-built interval never draws. */
const COUNTDOWN_TEXT = /^\d{2}:\d{2}(:\d{2})?$/;

/** A price-axis tag that counts down the ticks of price a range bar still needs to span. */
const RANGE_COUNTDOWN_TEXT = /^\d+R$/;

/** The offsets after the stub clock at which the two quotes lighting the M5 window's countdown arrive. */
const COUNTDOWN_QUOTE_OFFSETS_MS = [14_500, 15_500];

/** A tick of `timeMs` quoting `price` on both sides, so the bar it builds carries that price. */
export function tickAt(timeMs: number, price: string): IndicatorTick {
  return { timeMs, bid: price, ask: price, last: price, volume: 1 };
}

/** A live EURUSD quote at `timeMs`; `bid` follows the price the quote carries. */
export const quote = (timeMs: number, bid?: string) => eurusdQuote(timeMs, bid);

/** The bars the chart draws, oldest first. */
export async function chartBars(page: Page) {
  return page.evaluate(() => window.__chartTest?.data() ?? []);
}

/** Every price-axis row of text that `pattern` names, painted since the paints were last cleared. */
async function matchingPriceAxisTexts(page: Page, pattern: RegExp): Promise<string[]> {
  const rows = assembleGlyphRows(await priceAxisPaints(page));
  return rows.map((row) => row.text).filter((text) => pattern.test(text));
}

/** Every `mm:ss` the price axis painted since the paints were last cleared. */
export function countdownTexts(page: Page): Promise<string[]> {
  return matchingPriceAxisTexts(page, COUNTDOWN_TEXT);
}

/** Every `<n>R` tag the price axis painted since the paints were last cleared. */
export function rangeCountdownTexts(page: Page): Promise<string[]> {
  return matchingPriceAxisTexts(page, RANGE_COUNTDOWN_TEXT);
}

/**
 * Lights the clock countdown of the M5 window's forming bar, so a case that picks a tick-built interval can
 * then show that interval draws none. The forming bar comes first: the countdown reads that bar's own clock.
 */
export async function lightM5Countdown(page: Page): Promise<void> {
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle: eurusdFormingBar });
  for (const offsetMs of COUNTDOWN_QUOTE_OFFSETS_MS) {
    await pushEvent(page, 'quote-update', quote(STUB_NOW + offsetMs));
  }
  await expect.poll(async () => (await countdownTexts(page)).length).toBeGreaterThan(0);
}

/** The commands of `cmd` the app invoked, oldest first. */
export async function invocationsOf(page: Page, cmd: string): Promise<RecordedInvoke[]> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === cmd);
}

/** How many older tick pages the chart has asked the host for. */
export async function tickReads(page: Page): Promise<number> {
  return (await invocationsOf(page, 'request_older_chart_tick_bars')).length;
}

/** The bars the chart asked the host's tick read to show at once, once its opening show is recorded. */
export async function openingPaneBars(page: Page): Promise<number> {
  await expect.poll(async () => (await invocationsOf(page, 'show_chart_tick_bars')).length).toBeGreaterThan(0);
  const shows = await invocationsOf(page, 'show_chart_tick_bars');
  return Number(shows.at(-1)?.args.paneBars);
}

/** The one `show_chart_tick_bars` ask the chart made, asserted to be its only one. */
export async function singleTickBarsShow(page: Page): Promise<RecordedInvoke> {
  const shows = await invocationsOf(page, 'show_chart_tick_bars');
  expect(shows).toHaveLength(1);
  return shows[0];
}

/** The header button of the interval `label` names. */
export const intervalButton = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button', { name: label, exact: true });

/** Picks the interval `label` names, once the stub's own bar window is on the chart. */
export async function switchIntervalOnWindow(page: Page, label: string): Promise<void> {
  await openChart(page);
  await page.getByRole('button', { name: label, exact: true }).click();
}

/** Opens the interval menu hanging from the header's chevron. */
export async function openIntervalMenu(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'More timeframes' }).click();
  return page.getByRole('dialog', { name: 'Timeframes' });
}

/** Picks the interval that `label` names from the menu the chevron opens. */
export async function chooseInterval(page: Page, label: string): Promise<void> {
  const menu = await openIntervalMenu(page);
  await menu.getByRole('button', { name: label, exact: true }).click();
  await expect(menu).toHaveCount(0);
}

/** Types `text` into the menu's interval input, which adds the interval it names and draws it at once. */
export async function chooseTypedInterval(page: Page, text: string): Promise<void> {
  const menu = await openIntervalMenu(page);
  const input = menu.getByLabel('Custom interval', { exact: true });
  await input.fill(text);
  await input.press('Enter');
  await expect(menu).toHaveCount(0);
}
