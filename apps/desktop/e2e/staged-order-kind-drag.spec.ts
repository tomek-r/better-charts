import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { resolveStagedDragOrderKind } from '../src/features/chart/engine/trading/stagedOrderKind';
import { openTradePanel } from './helpers/panel';
import { gotoWithStub, stubInvocations } from './helpers/tauriStub';

type Quote = { bid: number; ask: number };
type OrderSide = 'buy' | 'sell' | '';
type StagedOrderKind = 'market' | 'limit' | 'stop';

type DragOrderKindInput = {
  side: OrderSide;
  price: number;
  quote?: Quote;
  currentPrice?: number;
};

type ResolveCase = {
  title: string;
  input: DragOrderKindInput;
  expected: StagedOrderKind | undefined;
};

const TWO_SIDED_SPREAD: Quote = { bid: 1.0846, ask: 1.085 };
const ZERO_SPREAD: Quote = { bid: 1.085, ask: 1.085 };
const REFERENCE_PRICE = 1.085;

function spreadCase(
  side: OrderSide,
  price: number,
  quote: Quote,
  expected: StagedOrderKind,
  title: string,
): ResolveCase {
  return {
    title,
    input: { side, price, quote, currentPrice: REFERENCE_PRICE },
    expected,
  };
}

const SPREAD_CASES: readonly ResolveCase[] = [
  spreadCase('buy', 1.0845, TWO_SIDED_SPREAD, 'limit', 'buy below the spread resolves to limit'),
  spreadCase('buy', 1.0851, TWO_SIDED_SPREAD, 'stop', 'buy above the spread resolves to stop'),
  spreadCase('buy', 1.0846, TWO_SIDED_SPREAD, 'market', 'buy on the bid resolves to market'),
  spreadCase('buy', 1.0848, TWO_SIDED_SPREAD, 'market', 'buy inside the spread resolves to market'),
  spreadCase('buy', 1.085, TWO_SIDED_SPREAD, 'market', 'buy on the ask resolves to market'),
  spreadCase('sell', 1.0845, TWO_SIDED_SPREAD, 'stop', 'sell below the spread resolves to stop'),
  spreadCase('sell', 1.0851, TWO_SIDED_SPREAD, 'limit', 'sell above the spread resolves to limit'),
  spreadCase('sell', 1.0846, TWO_SIDED_SPREAD, 'market', 'sell on the bid resolves to market'),
  spreadCase('sell', 1.0848, TWO_SIDED_SPREAD, 'market', 'sell inside the spread resolves to market'),
  spreadCase('sell', 1.085, TWO_SIDED_SPREAD, 'market', 'sell on the ask resolves to market'),
];

const ZERO_SPREAD_CASES: readonly ResolveCase[] = [
  spreadCase('buy', 1.085, ZERO_SPREAD, 'market', 'buy at the single price resolves to market'),
  spreadCase('sell', 1.085, ZERO_SPREAD, 'market', 'sell at the single price resolves to market'),
  spreadCase('buy', 1.0849, ZERO_SPREAD, 'limit', 'buy below the single price resolves to limit'),
  spreadCase('sell', 1.0849, ZERO_SPREAD, 'stop', 'sell below the single price resolves to stop'),
];

const FALLBACK_CASES: readonly ResolveCase[] = [
  {
    title: 'price below the current price resolves to limit',
    input: { side: 'buy', price: 1.084, currentPrice: REFERENCE_PRICE },
    expected: 'limit',
  },
  {
    title: 'price at the current price resolves to market',
    input: { side: 'buy', price: 1.085, currentPrice: REFERENCE_PRICE },
    expected: 'market',
  },
];

const INVALID_CASES: readonly ResolveCase[] = [
  {
    title: 'empty side resolves to undefined',
    input: { side: '', price: 1.0848, quote: TWO_SIDED_SPREAD, currentPrice: REFERENCE_PRICE },
    expected: undefined,
  },
  {
    title: 'NaN price resolves to undefined',
    input: { side: 'buy', price: Number.NaN, quote: TWO_SIDED_SPREAD, currentPrice: REFERENCE_PRICE },
    expected: undefined,
  },
  {
    title: 'zero price resolves to undefined',
    input: { side: 'buy', price: 0, quote: TWO_SIDED_SPREAD, currentPrice: REFERENCE_PRICE },
    expected: undefined,
  },
  {
    title: 'negative price resolves to undefined',
    input: { side: 'sell', price: -1, quote: TWO_SIDED_SPREAD, currentPrice: REFERENCE_PRICE },
    expected: undefined,
  },
  {
    title: 'missing quote and current price resolves to undefined',
    input: { side: 'buy', price: 1.0848 },
    expected: undefined,
  },
  {
    title: 'invalid quote without a current price resolves to undefined',
    input: { side: 'buy', price: 1.0848, quote: { bid: Number.NaN, ask: Number.NaN } },
    expected: undefined,
  },
  {
    title: 'invalid current price without a quote resolves to undefined',
    input: { side: 'buy', price: 1.0848, currentPrice: Number.NaN },
    expected: undefined,
  },
];

function registerResolveCases(title: string, cases: readonly ResolveCase[]): void {
  test.describe(title, () => {
    for (const resolveCase of cases) {
      test(resolveCase.title, () => {
        expect(
          resolveStagedDragOrderKind(
            resolveCase.input.price,
            resolveCase.input.side,
            resolveCase.input.quote,
            resolveCase.input.currentPrice,
          ),
        ).toBe(resolveCase.expected);
      });
    }
  });
}

test.describe('resolveStagedDragOrderKind', () => {
  registerResolveCases('with a bid/ask spread', SPREAD_CASES);
  registerResolveCases('at a zero spread', ZERO_SPREAD_CASES);
  registerResolveCases('when the quote is missing', FALLBACK_CASES);
  registerResolveCases('when the input is invalid', INVALID_CASES);
});

type OrderKindLabel = 'Market' | 'Limit' | 'Stop' | 'Stop Limit';

type ChartRect = { x: number; y: number; width: number; height: number };
type PriceRange = { min: number; max: number };

type ChartGeometry = {
  chartRect: ChartRect | null;
  priceRange: PriceRange | null;
  entryLineY: number | null;
  orderKindLabel: OrderKindLabel | null;
};

type ReadyChartGeometry = {
  chartRect: ChartRect;
  priceRange: PriceRange;
  entryLineY: number;
  orderKindLabel: OrderKindLabel | null;
};

type StubDiagnostics = {
  pageErrors: readonly unknown[];
  consoleErrors: readonly unknown[];
};

type EntryDragCase = {
  title: string;
  side: 'buy' | 'sell';
  prices: readonly number[];
  kind: OrderKindLabel;
  entry?: string;
};

type StopLimitDrag = {
  title: string;
  prices: readonly number[];
};

const BELOW_SPREAD_PRICE = 1.084;
const ABOVE_SPREAD_PRICE = 1.086;
const INSIDE_SPREAD_PRICE = 1.0848;
const BUY_QUOTE_PRICE = '1.085';
const SELL_QUOTE_PRICE = '1.0846';
const ENTRY_DRAG_X_RATIO = 0.45;
const ENTRY_DRAG_STEPS = 10;
const STOP_LIMIT_ORDER_PRICE = '1.0855';
const STOP_LIMIT_LIMIT_PRICE = '1.0852';

const ENTRY_DRAG_CASES: readonly EntryDragCase[] = [
  {
    title: 'buy dragged below the spread stages a limit order',
    side: 'buy',
    prices: [BELOW_SPREAD_PRICE],
    kind: 'Limit',
  },
  {
    title: 'buy dragged above the spread stages a stop order',
    side: 'buy',
    prices: [ABOVE_SPREAD_PRICE],
    kind: 'Stop',
  },
  {
    title: 'buy dragged below then inside the spread returns to market',
    side: 'buy',
    prices: [BELOW_SPREAD_PRICE, INSIDE_SPREAD_PRICE],
    kind: 'Market',
    entry: BUY_QUOTE_PRICE,
  },
  {
    title: 'sell dragged above the spread stages a limit order',
    side: 'sell',
    prices: [ABOVE_SPREAD_PRICE],
    kind: 'Limit',
  },
  {
    title: 'sell dragged below the spread stages a stop order',
    side: 'sell',
    prices: [BELOW_SPREAD_PRICE],
    kind: 'Stop',
  },
  {
    title: 'sell dragged above then inside the spread returns to market',
    side: 'sell',
    prices: [ABOVE_SPREAD_PRICE, INSIDE_SPREAD_PRICE],
    kind: 'Market',
    entry: SELL_QUOTE_PRICE,
  },
];

const STOP_LIMIT_DRAGS: readonly StopLimitDrag[] = [
  { title: 'below the spread', prices: [BELOW_SPREAD_PRICE] },
  { title: 'into the spread', prices: [INSIDE_SPREAD_PRICE] },
];

async function readChartGeometry(page: Page): Promise<ChartGeometry> {
  return page.evaluate(() => {
    const testWindow = window as unknown as {
      __stagedWidgetTest: { geometry(): ChartGeometry };
    };
    return testWindow.__stagedWidgetTest.geometry();
  });
}

function isReadyGeometry(geometry: ChartGeometry): geometry is ReadyChartGeometry {
  return geometry.chartRect !== null && geometry.priceRange !== null && geometry.entryLineY !== null;
}

async function readReadyGeometry(page: Page): Promise<ReadyChartGeometry> {
  await expect
    .poll(async () => isReadyGeometry(await readChartGeometry(page)), {
      message: 'chart geometry should expose a rect, a price range and an entry line',
    })
    .toBe(true);
  const geometry = await readChartGeometry(page);
  if (isReadyGeometry(geometry)) {
    return geometry;
  }
  throw new Error('chart geometry never became ready');
}

function targetYForPrice(geometry: ReadyChartGeometry, targetPrice: number): number {
  const ratio = (geometry.priceRange.max - targetPrice) / (geometry.priceRange.max - geometry.priceRange.min);
  return geometry.chartRect.y + ratio * geometry.chartRect.height;
}

async function dragEntryToPrice(page: Page, targetPrice: number): Promise<void> {
  const geometry = await readReadyGeometry(page);
  const x = geometry.chartRect.x + geometry.chartRect.width * ENTRY_DRAG_X_RATIO;
  const targetY = targetYForPrice(geometry, targetPrice);
  await page.mouse.move(x, geometry.entryLineY);
  await page.mouse.down();
  await page.mouse.move(x, targetY, { steps: ENTRY_DRAG_STEPS });
  await page.mouse.up();
}

async function dragEntryToPrices(page: Page, prices: readonly number[]): Promise<void> {
  for (const targetPrice of prices) {
    await dragEntryToPrice(page, targetPrice);
  }
}

function orderKindTab(page: Page, kind: OrderKindLabel): Locator {
  return page.locator('.ticket-type-tab', { hasText: new RegExp(`^${kind}$`) });
}

async function expectStagedKind(page: Page, kind: OrderKindLabel, entry?: string): Promise<void> {
  await expect(orderKindTab(page, kind)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await readChartGeometry(page)).orderKindLabel).toBe(kind);
  if (entry !== undefined) {
    await expect(page.getByLabel('Order price')).toHaveValue(entry);
  }
}

async function expectNothingSubmitted(page: Page, collected: StubDiagnostics): Promise<void> {
  const invocations = await stubInvocations(page);
  expect(JSON.stringify(invocations)).not.toContain('submit_order');
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
}

test.describe('staged order kind drag', () => {
  for (const dragCase of ENTRY_DRAG_CASES) {
    test(dragCase.title, async ({ page }) => {
      const collected = await gotoWithStub(page);
      await openTradePanel(page);
      await page.locator(`.ticket-quote-side.${dragCase.side}`).click();
      await dragEntryToPrices(page, dragCase.prices);
      await expectStagedKind(page, dragCase.kind, dragCase.entry);
      await expectNothingSubmitted(page, collected);
    });
  }

  async function stageStopLimitBuy(page: Page): Promise<StubDiagnostics> {
    const collected = await gotoWithStub(page);
    await openTradePanel(page);
    await page.locator('.ticket-quote-side.buy').click();
    await orderKindTab(page, 'Stop Limit').click();
    await page.getByLabel('Order price').fill(STOP_LIMIT_ORDER_PRICE);
    await page.getByLabel('Limit price').fill(STOP_LIMIT_LIMIT_PRICE);
    return collected;
  }

  async function switchSideKeepingEntry(
    page: Page,
    side: 'buy' | 'sell',
    expectedKind: OrderKindLabel,
    expectedEntry: string,
    expectedLineY?: number,
  ): Promise<void> {
    const sideButton = page.locator(`.ticket-quote-side.${side}`);
    await sideButton.click();
    await expect(sideButton).toHaveAttribute('aria-pressed', 'true');
    await expectStagedKind(page, expectedKind, expectedEntry);
    if (expectedLineY !== undefined) {
      expect((await readReadyGeometry(page)).entryLineY).toBeCloseTo(expectedLineY, 1);
    }
  }

  for (const stopLimitDrag of STOP_LIMIT_DRAGS) {
    test(`stop limit dragged ${stopLimitDrag.title} stays a stop limit`, async ({ page }) => {
      const collected = await stageStopLimitBuy(page);
      await dragEntryToPrices(page, stopLimitDrag.prices);
      await expectStagedKind(page, 'Stop Limit');
      await expectNothingSubmitted(page, collected);
    });
  }

  for (const flipCase of [
    {
      title: 'switching buy limit to sell and back keeps the handler in place and adjusts order kind',
      dragPrice: BELOW_SPREAD_PRICE,
      initialKind: 'Limit' as const,
      flips: [
        { side: 'sell' as const, kind: 'Stop' as const },
        { side: 'buy' as const, kind: 'Limit' as const },
      ],
    },
    {
      title: 'switching buy stop to sell keeps the handler in place and becomes sell limit',
      dragPrice: ABOVE_SPREAD_PRICE,
      initialKind: 'Stop' as const,
      flips: [{ side: 'sell' as const, kind: 'Limit' as const }],
    },
  ]) {
    test(flipCase.title, async ({ page }) => {
      const collected = await gotoWithStub(page);
      await openTradePanel(page);
      await page.locator('.ticket-quote-side.buy').click();
      await dragEntryToPrices(page, [flipCase.dragPrice]);
      await expectStagedKind(page, flipCase.initialKind);
      const beforeGeo = await readReadyGeometry(page);
      const beforeEntry = await page.getByLabel('Order price').inputValue();
      for (const flip of flipCase.flips) {
        await switchSideKeepingEntry(page, flip.side, flip.kind, beforeEntry, beforeGeo.entryLineY);
      }
      await expectNothingSubmitted(page, collected);
    });
  }

  test('switching side on a stop limit keeps both kind and entry price', async ({ page }) => {
    const collected = await stageStopLimitBuy(page);
    await switchSideKeepingEntry(page, 'sell', 'Stop Limit', STOP_LIMIT_ORDER_PRICE);
    await expectNothingSubmitted(page, collected);
  });
});
