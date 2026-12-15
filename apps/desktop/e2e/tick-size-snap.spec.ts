import { expect, test, type Page } from '@playwright/test';
import { snapToTickSize, ticketPrice } from '../src/shared/format';
import type { Candle } from '../src/shared/bridge/types';
import { brokerSymbolFixture, gotoWithStub, STUB_NOW, wasInvoked } from './helpers/tauriStub';
import { openTradePanel } from './helpers/panel';
import { stagedState } from './helpers/stagedWidget';

const TICK_SIZE = 0.25;
const DIGITS = 2;
/** Bars the seeded window holds, one M5 bar apart. */
const CANDLE_COUNT = 10;
const M5_INTERVAL_MS = 300_000;
/** How far each staged exit handle is dragged, in pixels: the SL away from the entry, the TP the other way. */
const DRAG_DISTANCE_Y = { sl: 30, tp: -30 } as const;

/** A `US100.pro`-style symbol: two digits, but prices only move in 0.25 steps. */
const coarseTickSymbol = brokerSymbolFixture('EURUSD', 'US 100 (coarse tick fixture)', {
  digits: DIGITS,
  tickSize: '0.25',
  pointSize: '0.01',
  stopsLevel: 0,
});

/**
 * Ten M5 candles on a `US100.pro`-scale window (26000 .. 26150), so the seeded
 * 26086.50 quote and the exit handles dragged around it sit inside the price
 * axis the chart fits to its bars.
 */
function coarseTickCandles(): Candle[] {
  return Array.from({ length: CANDLE_COUNT }, (_, index) => {
    const open = 26000 + index * 15;
    return {
      timeMs: STUB_NOW - (CANDLE_COUNT - 1 - index) * M5_INTERVAL_MS,
      open: open.toFixed(DIGITS),
      high: (open + 12).toFixed(DIGITS),
      low: (open - 12).toFixed(DIGITS),
      close: (open + 6).toFixed(DIGITS),
      tickVolume: 100,
      spread: 25,
      realVolume: 0,
    };
  });
}

function expectOnTickSize(rawPrice: string | undefined): void {
  const price = Number(rawPrice);
  expect(Number.isFinite(price)).toBe(true);
  const steps = price / TICK_SIZE;
  expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-9);
}

type StagedBox = { x: number; y: number; w: number; h: number };
type StagedLabelGeometry = { level: string; box: StagedBox };

/** The on-chart staged widget's geometry, as exposed by the e2e harness. */
type StagedGeometry = { labels: StagedLabelGeometry[]; slHandle: StagedBox | null; tpHandle: StagedBox | null };

async function stagedGeometry(page: Page): Promise<StagedGeometry | null> {
  return page.evaluate(() => {
    const harness = window as unknown as {
      __stagedWidgetTest?: { geometry: () => StagedGeometry | null };
    };
    return harness.__stagedWidgetTest?.geometry() ?? null;
  });
}

/**
 * The box to grab for `level`: its painted label row once the level is set, else
 * the handle that floats beside the entry line while the level is unset.
 */
async function exitBox(page: Page, level: 'sl' | 'tp'): Promise<StagedBox | null> {
  const geometry = await stagedGeometry(page);
  if (!geometry) {
    return null;
  }
  return (
    geometry.labels.find((label) => label.level === level)?.box ??
    (level === 'sl' ? geometry.slHandle : geometry.tpHandle)
  );
}

/** Drags the widget's exit handle for `level` by `deltaY` pixels, from the middle of its box. */
async function dragLabel(page: Page, level: 'sl' | 'tp', deltaY: number): Promise<void> {
  await expect
    .poll(async () => (await exitBox(page, level)) !== null, {
      message: `the staged widget should expose a ${level} handle to drag`,
    })
    .toBe(true);
  const box = await exitBox(page, level);
  if (!box) {
    throw new Error(`The staged widget has no ${level} handle to drag`);
  }
  const x = box.x + box.w / 2;
  const y = box.y + box.h / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + deltaY, { steps: 4 });
  await page.mouse.up();
}

test.describe('ticketPrice tick size snapping', () => {
  test('snaps to the symbol tick size instead of the digits grid', () => {
    expect(ticketPrice(26008.58, DIGITS, TICK_SIZE)).toBe('26008.5');
    expect(ticketPrice(26132.26, DIGITS, TICK_SIZE)).toBe('26132.25');
    expect(ticketPrice(26008.58, DIGITS, 0.1)).toBe('26008.6');
    expect(ticketPrice(26008.58, DIGITS, 0.5)).toBe('26008.5');
  });

  test('keeps the plain digits rounding for symbols without a tick size', () => {
    expect(ticketPrice(26008.58, DIGITS, undefined)).toBe('26008.58');
  });

  test('snapToTickSize rounds to the nearest step and ignores unusable tick sizes', () => {
    expect(snapToTickSize(26008.58, TICK_SIZE)).toBe(26008.5);
    expect(snapToTickSize(26132.26, TICK_SIZE)).toBe(26132.25);
    expect(snapToTickSize(26008.58, undefined)).toBe(26008.58);
    expect(snapToTickSize(26008.58, 0)).toBe(26008.58);
  });
});

test.describe('staged order on a coarse tick size symbol', () => {
  test('dragged stop loss and take profit reach request_order_check on tick size steps', async ({ page }) => {
    const candles = coarseTickCandles();
    await gotoWithStub(page, {
      symbolInfo: coarseTickSymbol,
      historyByTimeframe: { M5: candles },
      responses: {
        get_market_snapshot: { symbol: 'EURUSD', timeframe: 'M5', complete: true, candles },
        get_quote_snapshot: {
          symbol: 'EURUSD',
          timeMs: STUB_NOW,
          bid: '26086.25',
          ask: '26086.50',
          last: '26086.50',
          volume: 10,
          volumeReal: '0',
          flags: 0,
        },
      },
    });
    await openTradePanel(page);

    await page.locator('.ticket-quote-side.buy').click();
    await expect.poll(() => stagedState(page)).toBe(true);

    await dragLabel(page, 'sl', DRAG_DISTANCE_Y.sl);
    await dragLabel(page, 'tp', DRAG_DISTANCE_Y.tp);

    await page.getByRole('button', { name: 'Start creating order' }).click();

    await expect.poll(async () => (await wasInvoked(page, 'request_order_check')) !== undefined).toBe(true);
    expectOnTickSize((await wasInvoked(page, 'request_order_check'))?.args.stopLoss as string);
    expectOnTickSize((await wasInvoked(page, 'request_order_check'))?.args.takeProfit as string);
  });
});
