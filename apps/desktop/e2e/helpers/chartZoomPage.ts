import { expect, type Page } from '@playwright/test';
import type {
  PaneScaleReading,
  PriceScaleReading,
} from '../../src/features/chart/engine/priceScale/priceScaleReadings';
import { LENGTH_INPUT } from '../../src/features/indicators/indicatorInputs';
import { CHART_HOST_SELECTOR } from './chartHost';
import { panePoint, type AnchorClick } from './drawingToolsPage';

/**
 * The chart's panes as the browser cases read them: the slots and prices a frame puts on a pane, the pane a
 * frame's prices belong to, and the indicator pane a frame drawn below the price pane lands on.
 */

/** The slots a view spans, as the chart's time scale reports them. */
export interface VisibleRange {
  readonly from: number;
  readonly to: number;
}

/** What the price pane shows: the slots it spans and the price scale it draws. */
export interface PaneState {
  readonly range: VisibleRange | null;
  readonly scale: PriceScaleReading;
}

/** Half a slot: the middle of a slot, where a view that frames slots runs from and to. */
const SLOT_MIDDLE = 0.5;

/** A hundredth of a slot of slack for the view a zoom step lands on. */
export const SLOT_SLACK = 0.01;

/** Half a slot of slack for the view a frame drawn by pointer snaps to the bars it framed. */
const HALF_SLOT_SLACK = 0.5;

/** The pane under the price pane: where an indicator drawn in a pane of its own lands. */
export const INDICATOR_PANE = 1;

/** The panes the chart holds once the RSI is attached: the price pane and the RSI's own. */
const TWO_PANES = 2;

/** The RSI an own-pane frame lands on: the instance id it is attached as, and its definition. */
export const RSI_PANE = 'pane-rsi';
const RSI_DEFINITION = 'rsi';

/** The length the RSI warms up over the stub's ten bars with. */
const RSI_LENGTH = 2;

/** Whether a zoom step is left to put back. */
export async function canZoomOut(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__chartTest!.canZoomOut());
}

/** What the price pane shows right now, both readings taken in one task so no write lands between them. */
export async function paneState(page: Page): Promise<PaneState> {
  return page.evaluate(() => ({
    range: window.__chartTest!.visibleRange(),
    scale: window.__chartTest!.priceScale(),
  }));
}

/** Whether a pane's range is `wanted`, within `slack` slots of it. */
export function rangeIsNear(shown: VisibleRange | null, wanted: VisibleRange | null, slack: number): boolean {
  if (shown === null || wanted === null) {
    return false;
  }
  return Math.abs(shown.from - wanted.from) <= slack && Math.abs(shown.to - wanted.to) <= slack;
}

/** The range a view runs middle to middle over, from slot `left` to slot `right`. */
function slotsRange(left: number, right: number): VisibleRange {
  return { from: left + SLOT_MIDDLE, to: right - SLOT_MIDDLE };
}

/** Whether a pane spans the slots between `left` and `right` as a zoom step lands on them. */
export function spansSlots(range: VisibleRange | null, left: number, right: number): boolean {
  return rangeIsNear(range, slotsRange(left, right), SLOT_SLACK);
}

/** Whether a pane spans the slots a frame drawn by pointer asked for, within half a slot of their middles. */
export function spansFramedSlots(range: VisibleRange | null, left: number, right: number): boolean {
  return rangeIsNear(range, slotsRange(left, right), HALF_SLOT_SLACK);
}

/** The prices the price pane shows and whether it fits them itself; the pane's own scale, not its row's. */
export async function pricePanePrices(page: Page): Promise<Pick<PriceScaleReading, 'autoScale' | 'range'>> {
  return page.evaluate(() => {
    const { autoScale, range } = window.__chartTest!.priceScale();
    return { autoScale, range };
  });
}

/** Pane `index`'s own right scale; a pane without one is a failure of the case that asked. */
export async function paneScale(page: Page, index: number): Promise<PaneScaleReading> {
  const scale = await page.evaluate((paneIndex) => window.__chartTest!.paneScale(paneIndex), index);
  if (scale === null) {
    throw new Error(`pane ${index} has no right price scale`);
  }
  return scale;
}

/** Whether two readings of one pane's scale hold the same visible prices. */
function holdsSamePrices(shown: PaneScaleReading, earlier: PaneScaleReading): boolean {
  return (
    shown.lowestVisiblePrice === earlier.lowestVisiblePrice && shown.highestVisiblePrice === earlier.highestVisiblePrice
  );
}

/** Asserts pane `index` holds other visible prices than it did before a frame landed on it. */
export async function expectPaneScaleChanged(page: Page, index: number, before: PaneScaleReading): Promise<void> {
  await expect.poll(async () => holdsSamePrices(await paneScale(page, index), before)).toBe(false);
}

/** Attaches the RSI onto a pane of its own and waits until that pane draws a range of its own. */
export async function attachRsiPane(page: Page): Promise<void> {
  const attached = await page.evaluate(
    ({ instance, definition, lengthKey, length }) =>
      window.__chartTest!.attachIndicator(instance, definition, { [lengthKey]: length }),
    { instance: RSI_PANE, definition: RSI_DEFINITION, lengthKey: LENGTH_INPUT, length: RSI_LENGTH },
  );
  expect(attached).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__chartTest!.paneCount())).toBe(TWO_PANES);
  await expect.poll(async () => (await paneScale(page, INDICATOR_PANE)).lowestVisiblePrice).not.toBeNull();
}

/** Where an anchor click on the indicator pane under the price pane falls: `down` of the way down that pane. */
export async function indicatorAnchorPoint(page: Page, anchor: AnchorClick): Promise<{ x: number; y: number }> {
  const [slot, down] = anchor;
  const host = (await page.locator(CHART_HOST_SELECTOR).boundingBox())!;
  const { paneHeight, timeAxisHeight } = await page.evaluate(() => window.__chartTest!.priceScale());
  const paneTop = paneHeight / host.height;
  const paneSpan = (host.height - paneHeight - timeAxisHeight) / host.height;
  return panePoint(page, slot, paneTop + paneSpan * down);
}
