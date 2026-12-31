import { test, expect, type Page } from '@playwright/test';
import { candleX } from './helpers/chartTest';
import { gotoWithStub, STUB_NOW } from './helpers/tauriStub';
import type { PointerReadout } from '../src/features/chart/engine/legend/pointerReadoutPrimitive';
import { FORECAST_MEASURE_RAIL_GROUP } from '../src/features/tools/forecastMeasureRailGroup';
import { pickRailTool } from './helpers/toolRailPage';

/**
 * The crosshair tool: the rail's arrow reveals the tool menu (Escape closes it and
 * only it), the Crosshair row activates the crosshair lines, and every pointer reports
 * the bar time and price under the pointer together with the two axis labels it
 * paints.
 *
 * Assertions run against the controller's DEV test hook
 * (`__chartTest.pointerReadout()` for the resolved readout and the geometry of both
 * label boxes, `__chartTest.tool('crosshair')` for whether the lines are drawn) —
 * no pixel sampling. The expected time label is
 * rebuilt here from `STUB_NOW` with the platform's own UTC date parts, so the
 * production formatter is checked against an independent construction.
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BAR_MS = 300_000;

/** The reference label format, rebuilt from raw UTC parts: `Wed 30 Sep '26  07:51`. */
function expectedLabel(seconds: number): string {
  const at = new Date(seconds * 1000);
  const [date, clock] = at.toISOString().split('T');
  const [year, month, day] = date.split('-');
  return `${WEEKDAYS[at.getUTCDay()]} ${Number(day)} ${MONTHS[Number(month) - 1]} '${year.slice(2)}  ${clock.slice(0, 5)}`;
}

async function pointerReadout(page: Page): Promise<PointerReadout | null> {
  return page.evaluate(() => window.__chartTest?.pointerReadout() ?? null);
}

/** Whether the crosshair tool is drawing its lines (active, pointer over the pane). */
async function linesVisible(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => window.__chartTest?.tool('crosshair')?.linesVisible());
}

async function chartBars(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest?.data().length ?? 0);
}

async function chartGeometry(page: Page): Promise<{ paneWidth: number; paneHeight: number }> {
  const host = (await page.locator('.chart-host').boundingBox())!;
  const axis = await page.evaluate(() => {
    const w = window as unknown as {
      __chartTest?: { priceScale(): { axisWidth: number; paneHeight: number } };
    };
    return w.__chartTest?.priceScale() ?? { axisWidth: 0, paneHeight: 0 };
  });
  return { paneWidth: host.width - axis.axisWidth, paneHeight: axis.paneHeight };
}

/** Points at a page coordinate where a bar sits and waits for the readout it reports there. */
async function pointAtBar(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await expect.poll(async () => (await pointerReadout(page)) !== null).toBe(true);
}

/** Points at a page coordinate where the crosshair has nothing to report: over the axis, off the chart. */
async function pointAtNothing(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await expect.poll(async () => await pointerReadout(page)).toBeNull();
}

/** Points at a page coordinate and waits for the readout to carry its formatted price label. */
async function pointAtPriceLabel(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await expect.poll(async () => (await pointerReadout(page))?.priceLabel).not.toBeNull();
}

/** Selects the crosshair tool the way the owner does: rail arrow → Crosshair row. */
async function selectCrosshair(page: Page): Promise<void> {
  await openToolMenu(page);
  const menu = page.locator('.tool-flyout');
  await menu.getByRole('menuitemradio', { name: 'Crosshair pointer' }).click();
  await expect(pointerHeadIcon(page)).toHaveAttribute('data-icon', 'crosshair');
  await expect(menu).toHaveCount(0);
}

/** The pointer group's head button — it shows the group's active tool. */
const pointerHead = (page: Page) => page.locator('.tool-rail button[aria-label="Pointer tools"]');
const pointerHeadIcon = (page: Page) => pointerHead(page).locator('.drawing-tool-icon');

/**
 * The pointer group of the rail. The rail renders one split button per group, so the split button, its
 * arrow tab and its chevron are only unambiguous inside the pointer group's own box — the trend line
 * group has the same parts.
 */
const pointerGroup = (page: Page) => page.locator('[data-tool-group="pointers"]');

/**
 * The arrow tab and the crosshair icon both open the tool menu, so the pointer has
 * to be on the split button first — the tab is revealed on hover/focus
 * (TV-style) and is not clickable while it is hidden.
 */
async function openToolMenu(page: Page): Promise<void> {
  // Park off the rail first: Escape hides the chevron until the pointer comes
  // back, and hover() alone emits no fresh pointerenter while it is still there.
  await page.mouse.move(700, 700);
  await pointerGroup(page).locator('.tool-rail-split').hover();
  await expect(pointerGroup(page).locator('.tool-rail-arrow')).toBeVisible();
  await pointerGroup(page).locator('.tool-rail-arrow').click();
  await expect(page.locator('.tool-flyout')).toBeVisible();
}

/** The chevron's computed transform: `none` while the menu is closed, a 180 degree turn while open. */
async function arrowTransform(page: Page): Promise<string> {
  return pointerGroup(page)
    .locator('.tool-rail-arrow-glyph')
    .evaluate((glyph) => getComputedStyle(glyph).transform);
}

/** The gap the rail CSS leaves between the chevron tab and the menu it opens. */
const MENU_GAP_PX = 7;

test.describe('crosshair', () => {
  test('the tool menu opens 7px to the right of the chevron tab', async ({ page }) => {
    const { pageErrors } = await gotoWithStub(page);
    await openToolMenu(page);

    const tabBox = await pointerGroup(page).locator('.tool-rail-arrow').boundingBox();
    const menuBox = await page.locator('.tool-flyout').boundingBox();
    if (!tabBox || !menuBox) {
      throw new Error('expected the chevron tab and the tool menu to be laid out');
    }

    const tabRightEdge = tabBox.x + tabBox.width;
    expect(menuBox.x - tabRightEdge).toBeCloseTo(MENU_GAP_PX, 0);
    expect(pageErrors).toEqual([]);
  });

  test('the rail arrow opens the tool menu, Escape closes only the menu, and the crosshair becomes the active tool', async ({
    page,
  }) => {
    const { pageErrors } = await gotoWithStub(page);
    const arrow = pointerGroup(page).locator('.tool-rail-arrow');
    const head = pointerHead(page);
    const menu = page.locator('.tool-flyout');
    await expect(menu).toHaveCount(0);
    await expect(arrow).toHaveAttribute('aria-expanded', 'false');
    // The chevron points right, at the menu it opens.
    await expect.poll(() => arrowTransform(page)).toBe('none');
    await openToolMenu(page);
    await expect(arrow).toHaveAttribute('aria-expanded', 'true');
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    // The chevron is turned back at the rail while the menu is open.
    await expect.poll(() => arrowTransform(page)).toMatch(/^matrix\(-1, /);
    // The group lists exactly the two pointer tools, and neither carries a star.
    await expect(menu.getByRole('menuitemradio')).toHaveCount(2);
    await expect(menu).not.toContainText('★');
    await expect(menu.getByRole('menuitemradio', { name: 'Fixed range volume profile' })).toHaveCount(0);
    // Focus lands on the checked row — the arrow pointer, while no tool is active.
    await expect(menu.getByRole('menuitemradio', { name: 'Arrow pointer' })).toBeFocused();
    // Escape closes the menu, hands focus to the group's icon and takes the
    // pointer-only chevron away again.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(arrow).toHaveAttribute('aria-expanded', 'false');
    await expect(arrow).toBeHidden();
    await expect(head).toBeFocused();
    // The pointer is still on the tab it just clicked: leaving the rail and
    // hovering again (a fresh pointerenter) brings the chevron back.
    await page.mouse.move(700, 700);
    await expect(arrow).toBeHidden();
    await pointerGroup(page).locator('.tool-rail-split').hover();
    await expect(arrow).toBeVisible();
    // The group's icon opens the same menu; Escape closes it the same way.
    await head.click();
    await expect(menu).toBeVisible();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(arrow).toBeHidden();
    await expect(head).toBeFocused();
    // Selecting the crosshair pointer swaps the group head's icon to the crosshair.
    await selectCrosshair(page);
    await expect(head).toHaveClass(/active/);
    // Reopening the menu now focuses the crosshair row, the checked one.
    await openToolMenu(page);
    await expect(menu.getByRole('menuitemradio', { name: 'Crosshair pointer' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    // With the menu closed, Escape still cancels the active tool (unchanged rule).
    await page.keyboard.press('Escape');
    await expect(head).toHaveClass(/active/);
    await expect(pointerHeadIcon(page)).toHaveAttribute('data-icon', 'arrow');
    expect(pageErrors).toEqual([]);
  });

  for (const pointer of ['arrow', 'crosshair', 'profile'] as const) {
    test(`${pointer} pointer reports the bar time and price with both labels`, async ({ page }) => {
      const { pageErrors } = await gotoWithStub(page);
      await expect.poll(async () => chartBars(page), { timeout: 10_000 }).toBe(10);
      if (pointer === 'crosshair') {
        await selectCrosshair(page);
      } else if (pointer === 'profile') {
        await pickRailTool(page, FORECAST_MEASURE_RAIL_GROUP, 'Fixed range volume profile');
      }
      const host = (await page.locator('.chart-host').boundingBox())!;
      const pane = await chartGeometry(page);
      // Aim at the oldest real candle — far enough from the edge for the
      // time label to sit dead centre on the pointer — at 40% of the pane height.
      const timeMs = STUB_NOW - 9 * BAR_MS;
      const local = { x: await candleX(page, timeMs), y: Math.round(pane.paneHeight * 0.4) };
      await page.mouse.move(host.x + local.x, host.y + local.y);
      await expect.poll(async () => (await pointerReadout(page)) !== null, { timeout: 5_000 }).toBe(true);
      const state = (await pointerReadout(page))!;
      if (state.y === null) {
        throw new Error('Expected the pointer readout to name a pane y.');
      }
      const paneY = state.y;
      expect(await linesVisible(page)).toBe(pointer === 'crosshair');
      // The crosshair sits exactly under the pointer, in pane coordinates.
      expect(state.x).toBeCloseTo(local.x, 0);
      expect(paneY).toBeCloseTo(local.y, 0);
      // Time readout: the bar under the pointer, in the axis' own UTC frame.
      const seconds = timeMs / 1000;
      expect(state.timeSeconds).toBe(seconds);
      expect(state.timeLabel).toBe(expectedLabel(seconds));
      // Price readout: the series' own formatting of the price at that y.
      expect(state.priceLabel).toMatch(/^\d+\.\d+$/);
      expect(Number(state.priceLabel)).toBeCloseTo(state.price!, 4);
      // Price label (price-axis coordinates): flush with the axis' left edge, centred on the pointer.
      const price = state.priceLabelBox!;
      expect(price.x).toBe(0);
      expect(price.height).toBe(19); // priceTagHeight(11): level with the Bid/Ask tags
      expect(Math.abs(price.y + price.height / 2 - paneY)).toBeLessThanOrEqual(0.5); // whole-pixel top, odd height
      // Time badge (time-axis coordinates): centred on the pointer x, on the axis' top edge.
      const time = state.timeLabelBox!;
      expect(time.x + time.width / 2).toBeCloseTo(state.x, 0);
      expect(time.x).toBeGreaterThanOrEqual(0);
      expect(time.x + time.width).toBeLessThanOrEqual(pane.paneWidth + 1);
      expect(time.y).toBe(0);
      // Horizontal moves keep the price, vertical moves change it — the readout
      // tracks the pointer rather than the last resolved value.
      await page.mouse.move(host.x + local.x - 40, host.y + local.y);
      await expect.poll(async () => (await pointerReadout(page))?.price).toBe(state.price);
      await page.mouse.move(host.x + local.x - 40, host.y + local.y - 60);
      await expect.poll(async () => (await pointerReadout(page))?.price).not.toBe(state.price);
      // Near the pane's right edge the time label is pushed back inside the pane
      // instead of overflowing it.
      const last = { x: await candleX(page, STUB_NOW - BAR_MS), y: local.y };
      await page.mouse.move(host.x + last.x, host.y + last.y);
      await expect.poll(async () => (await pointerReadout(page))?.x).toBeCloseTo(last.x, 0);
      const edge = (await pointerReadout(page))!.timeLabelBox!;
      expect(edge.x + edge.width).toBeLessThanOrEqual(pane.paneWidth + 1);
      expect(edge.x + edge.width / 2).toBeCloseTo(Math.min(last.x, pane.paneWidth - edge.width / 2), 0);
      expect(pageErrors).toEqual([]);
    });
  }

  test('pointer labels hide outside the pane and survive switching tools', async ({ page }) => {
    const { pageErrors } = await gotoWithStub(page);
    await expect.poll(async () => chartBars(page), { timeout: 10_000 }).toBe(10);
    const host = (await page.locator('.chart-host').boundingBox())!;
    const pane = await chartGeometry(page);
    // A real bar supplies the time label; empty chart space has no bar time.
    const point = { x: await candleX(page, STUB_NOW - 5 * BAR_MS), y: Math.round(pane.paneHeight / 2) };
    // Arrow is the default pointer: it shows labels without crosshair lines.
    await pointAtPriceLabel(page, host.x + point.x, host.y + point.y);
    expect(await linesVisible(page)).toBe(false);
    await selectCrosshair(page);
    await pointAtBar(page, host.x + point.x, host.y + point.y);
    // Over the price axis the crosshair has no time/price to report: it hides.
    await pointAtNothing(page, host.x + pane.paneWidth + 20, host.y + point.y);
    // Leaving the chart hides it too.
    await pointAtBar(page, host.x + point.x, host.y + point.y);
    await pointAtNothing(page, host.x + point.x, host.y - 40);
    // Escape changes Crosshair to Arrow while the pointer stays in the pane.
    await pointAtBar(page, host.x + point.x, host.y + point.y);
    await page.locator('.chart-host').focus();
    await page.keyboard.press('Escape');
    await expect.poll(async () => linesVisible(page)).toBe(false);
    expect((await pointerReadout(page))?.priceLabel).not.toBeNull();
    expect((await pointerReadout(page))?.timeLabel).not.toBeNull();
    await pickRailTool(page, FORECAST_MEASURE_RAIL_GROUP, 'Fixed range volume profile');
    await pointAtPriceLabel(page, host.x + point.x, host.y + point.y);
    expect(await linesVisible(page)).toBe(false);
    expect(pageErrors).toEqual([]);
  });
});
