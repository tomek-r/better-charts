import { test, expect, type Page } from '@playwright/test';
import { gotoWithStub, pushEvent, STUB_NOW } from './helpers/tauriStub';
import type { Candle } from '../src/shared/bridge/types';

/**
 * Vertical drags and auto scale: a chart opens with auto scale on, a mostly vertical
 * drag on the plot holds the price range by hand (so the range follows the drag), a
 * mostly sideways drag leaves auto scale on, and `A` puts the scale back on the fit.
 * The tests drive real pointer positions against the chart host and read the scale
 * through the DEV `window.__chartTest` hook.
 */

interface ScaleSnapshot {
  autoScale: boolean;
  axisWidth: number;
  paneHeight: number;
  range: { from: number; to: number } | null;
}

interface ChartFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PointerAt {
  x: number;
  y: number;
}

const BAR_STEP_MS = 300_000;
const BAR_COUNT = 10;
const BASE_PRICE = 96;
const HIGH_OFFSET = 0.4;
const LOW_OFFSET = 0.4;
const RAISED_HIGH = 98;
const DRAG_DOWN_PX = 48;
/** The drag's first step, past the library's 5 px threshold, which does not move the chart yet. */
const DRAG_START_STEP_PX = 6;
/** The drag's second step, where the library takes the drag up and moves the chart with the pointer. */
const DRAG_GRAB_STEP_PX = 12;
/** The pixels the prices move by: the pointer's travel from the second step on. */
const DRAG_SHIFT_PX = DRAG_DOWN_PX - DRAG_GRAB_STEP_PX;
/** How far a price's y may land from where the pointer left it. */
const PIXEL_TOLERANCE_PX = 1;
const SIDEWAYS_DRAG_PX = 60;
const SIDEWAYS_DRIFT_PX = 3;
const AUTO_SCALE_BUTTON = /^Auto scale/;

/** Ten bars at one realistic price, so the chart opens on a single range a drag can move by hand. */
function priceSeries(): Candle[] {
  const newestOpen = Math.floor(STUB_NOW / BAR_STEP_MS) * BAR_STEP_MS;
  const baseBar = {
    open: (BASE_PRICE + 0.05).toFixed(2),
    high: (BASE_PRICE + HIGH_OFFSET).toFixed(2),
    low: (BASE_PRICE - LOW_OFFSET).toFixed(2),
    close: (BASE_PRICE + 0.1).toFixed(2),
    tickVolume: 100,
    spread: 1,
    realVolume: 100,
  };
  return Array.from({ length: BAR_COUNT }, (_, index) => ({
    ...baseBar,
    timeMs: newestOpen - (BAR_COUNT - 1 - index) * BAR_STEP_MS,
  }));
}

async function scaleSnapshot(page: Page): Promise<ScaleSnapshot> {
  const snapshot = await page.evaluate(() => {
    const hook = (window as unknown as { __chartTest?: { priceScale(): ScaleSnapshot } }).__chartTest;
    return hook === undefined ? null : hook.priceScale();
  });
  if (snapshot === null) {
    throw new Error('the chart test hook is not ready');
  }
  return snapshot;
}

/** The price's y in the price pane, in host CSS px, read through the DEV hook's `priceToY`. */
async function priceY(page: Page, price: number): Promise<number> {
  const y = await page.evaluate((value) => {
    const hook = (window as unknown as { __chartTest?: { priceToY(price: number): number } }).__chartTest;
    return hook === undefined ? null : hook.priceToY(value);
  }, price);
  if (y === null) {
    throw new Error('the chart test hook is not ready');
  }
  if (Number.isNaN(y)) {
    throw new Error('the price has no y in the price pane');
  }
  return y;
}

function barCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest?.data().length ?? 0);
}

async function frameOf(page: Page): Promise<ChartFrame> {
  const frame = await page.locator('.chart-host').boundingBox();
  if (frame === null) {
    throw new Error('the chart host is not laid out');
  }
  return frame;
}

async function openChart(page: Page): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const collected = await gotoWithStub(page, { historyByTimeframe: { M5: priceSeries() } });
  await expect.poll(() => barCount(page), { timeout: 10_000 }).toBe(BAR_COUNT);
  await expect.poll(async () => (await scaleSnapshot(page)).range).not.toBeNull();
  return collected;
}

function expectQuiet(collected: { pageErrors: string[]; consoleErrors: string[] }): void {
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
}

function plotPress(frame: ChartFrame, paneHeight: number): PointerAt {
  return { x: frame.x + frame.width * 0.45, y: frame.y + paneHeight * 0.35 };
}

/**
 * Drags the plot down by `distancePx` in three steps: a first step past the library's drag threshold, a
 * second step where the library takes the drag up, and then the full distance. The pointer's travel after
 * the second step is the distance the prices move by.
 */
async function dragDown(page: Page, from: PointerAt, distancePx: number): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + DRAG_START_STEP_PX);
  await page.mouse.move(from.x, from.y + DRAG_GRAB_STEP_PX);
  await page.mouse.move(from.x, from.y + distancePx);
  await page.mouse.up();
}

async function dragLeft(page: Page, from: PointerAt, distancePx: number, driftPx: number): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - distancePx, from.y + driftPx);
  await page.mouse.up();
}

async function revealPriceScaleRow(page: Page): Promise<void> {
  const frame = await frameOf(page);
  await page.mouse.move(frame.x + frame.width - 20, frame.y + frame.height / 2);
}

function rangeOf(snapshot: ScaleSnapshot): { from: number; to: number } {
  if (snapshot.range === null) {
    throw new Error('the price scale has no range');
  }
  return snapshot.range;
}

test('a chart opens with auto scale on and A pressed', async ({ page }) => {
  const collected = await openChart(page);
  expect((await scaleSnapshot(page)).autoScale).toBe(true);
  await revealPriceScaleRow(page);
  const autoButton = page.getByRole('button', { name: AUTO_SCALE_BUTTON });
  await expect(autoButton).toBeVisible();
  await expect(autoButton).toHaveAttribute('aria-pressed', 'true');
  expectQuiet(collected);
});

test('a vertical drag turns auto scale off and the prices follow the pointer', async ({ page }) => {
  const collected = await openChart(page);
  const opened = await scaleSnapshot(page);
  const before = rangeOf(opened);
  const frame = await frameOf(page);
  const fixedPrice = (before.from + before.to) / 2;
  const yBefore = await priceY(page, fixedPrice);
  await dragDown(page, plotPress(frame, opened.paneHeight), DRAG_DOWN_PX);
  await expect.poll(async () => (await scaleSnapshot(page)).autoScale).toBe(false);
  const after = rangeOf(await scaleSnapshot(page));
  expect(after.to - after.from).toBeCloseTo(before.to - before.from, 6);
  const yAfter = await priceY(page, fixedPrice);
  expect(Math.abs(yAfter - yBefore - DRAG_SHIFT_PX)).toBeLessThanOrEqual(PIXEL_TOLERANCE_PX);
  expectQuiet(collected);
});

test('a drag to the left with a few pixels of vertical movement keeps auto scale on', async ({ page }) => {
  const collected = await openChart(page);
  const opened = await scaleSnapshot(page);
  const frame = await frameOf(page);
  await dragLeft(page, plotPress(frame, opened.paneHeight), SIDEWAYS_DRAG_PX, SIDEWAYS_DRIFT_PX);
  expect((await scaleSnapshot(page)).autoScale).toBe(true);
  await revealPriceScaleRow(page);
  await expect(page.getByRole('button', { name: AUTO_SCALE_BUTTON })).toHaveAttribute('aria-pressed', 'true');
  expectQuiet(collected);
});

test('A turns auto scale back on after a vertical drag and fits the data again', async ({ page }) => {
  const collected = await openChart(page);
  const opened = await scaleSnapshot(page);
  const fitted = rangeOf(opened);
  const frame = await frameOf(page);
  await dragDown(page, plotPress(frame, opened.paneHeight), DRAG_DOWN_PX);
  await expect.poll(async () => (await scaleSnapshot(page)).autoScale).toBe(false);
  await revealPriceScaleRow(page);
  await page.getByRole('button', { name: AUTO_SCALE_BUTTON }).click();
  await expect.poll(async () => (await scaleSnapshot(page)).autoScale).toBe(true);
  await expect.poll(async () => rangeOf(await scaleSnapshot(page)).from).toBeCloseTo(fitted.from, 6);
  await expect.poll(async () => rangeOf(await scaleSnapshot(page)).to).toBeCloseTo(fitted.to, 6);
  expectQuiet(collected);
});

test('a live bar with a higher high widens the range while auto scale is on', async ({ page }) => {
  const collected = await openChart(page);
  const opened = await scaleSnapshot(page);
  const before = rangeOf(opened);
  const newest = priceSeries().at(-1);
  if (newest === undefined) {
    throw new Error('the series has no bars');
  }
  await pushEvent(page, 'bar-update', {
    symbol: 'EURUSD',
    timeframe: 'M5',
    candle: { ...newest, high: RAISED_HIGH.toFixed(2) },
  });
  await expect.poll(async () => rangeOf(await scaleSnapshot(page)).to).toBeGreaterThan(before.to + 0.5);
  const after = rangeOf(await scaleSnapshot(page));
  expect((await scaleSnapshot(page)).autoScale).toBe(true);
  expect(after.to).toBeCloseTo(RAISED_HIGH, 6);
  expect(after.from).toBeLessThanOrEqual(before.from + 1e-6);
  expect(after.to - after.from).toBeGreaterThan(before.to - before.from);
  expectQuiet(collected);
});
