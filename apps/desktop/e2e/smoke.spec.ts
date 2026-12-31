import { test, expect, type Locator, type Page } from '@playwright/test';
import { longIndexPortfolioSnapshot, openTradePanel } from './helpers/panel';
import { setupScreen } from './helpers/setupGuide';
import { gotoCollectingErrors, gotoWithStub, pushEvent, STUB_NOW } from './helpers/tauriStub';
import { openRailFlyout, pickRailTool, railGroupHead } from './helpers/toolRailPage';
import { FORECAST_MEASURE_RAIL_GROUP } from '../src/features/tools/forecastMeasureRailGroup';

// Without the Tauri shell, every `invoke()` call fails (window.__TAURI_INTERNALS__
// is missing). The app swallows those failures into its `tauriAvailable=false`
// fallback, but browser console noise mentioning tauri/invoke is expected.
const EXPECTED_CONSOLE_NOISE = /tauri|invoke/i;

function unexpectedConsoleErrors(consoleErrors: string[]) {
  return consoleErrors.filter((text) => !EXPECTED_CONSOLE_NOISE.test(text));
}

/** Whether `locator` is the topmost element at its own centre, so nothing is painted over it. */
async function isTopmostAtCentre(locator: Locator): Promise<boolean> {
  return locator.evaluate((element: HTMLElement) => {
    const previous = element.style.pointerEvents;
    element.style.pointerEvents = 'auto';
    try {
      const bounds = element.getBoundingClientRect();
      return document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === element;
    } finally {
      element.style.pointerEvents = previous;
    }
  });
}

/** Asserts the chart's chrome — host, heading, tool rail and the topbar toggles — reads `visibility`. */
async function expectChartChrome(page: Page, visibility: 'hidden' | 'visible'): Promise<void> {
  await expect(page.locator('.chart-host')).toHaveCSS('visibility', visibility);
  await expect(page.locator('.chart-heading')).toHaveCSS('visibility', visibility);
  await expect(page.locator('.tool-rail')).toHaveCSS('visibility', visibility);
  await expect(page.getByLabel('Search symbols')).toHaveCSS('visibility', visibility);
  await expect(page.getByLabel('Toggle trade panel')).toHaveCSS('visibility', visibility);
}

test('page loads with the Better Charts title and no uncaught errors', async ({ page }) => {
  const { pageErrors, consoleErrors } = await gotoCollectingErrors(page);
  // Brand shows the app version — injected from package.json, never hardcoded.
  const brandVersion = page.locator('.brand small');
  await expect(brandVersion).toHaveText(/^v\d+\.\d+\.\d+$/);
  // The document title carries the same version, written into the built HTML.
  await expect(page).toHaveTitle(`Better Charts ${(await brandVersion.textContent()) ?? ''}`);
  // Uncaught page errors always fail the smoke test.
  expect(pageErrors).toEqual([]);
  // Console errors are allowed only when they mention the missing Tauri runtime.
  expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
});

test('sidebar keeps the trading surfaces and drops the status/account/profile cards', async ({ page }) => {
  // The shared setup screen covers the window without a bridge, so the panel needs a connected stub.
  const { pageErrors } = await gotoWithStub(page);
  // The panel is a slide-out drawer now (closed by default) — open it first.
  await openTradePanel(page);
  const sidebar = page.locator('aside.trade-panel');
  await expect(sidebar).toBeVisible();
  // KEEP: the order ticket. Positions needs a portfolio snapshot, so its
  // visible pin lives in execution-flow's stubbed connect test.
  await expect(sidebar.locator('section.order-ticket')).toBeVisible();
  // The Order panel is gone — command lifecycle is log-only (owner).
  await expect(sidebar.locator('section.order-panel-card')).toHaveCount(0);
  // REMOVED from the right panel:
  await expect(sidebar.locator('.status-hero')).toHaveCount(0);
  await expect(sidebar.locator('.instrument-card')).toHaveCount(0);
  await expect(sidebar.locator('.account-card')).toHaveCount(0);
  await expect(sidebar.locator('.profile-card')).toHaveCount(0);
  await expect(sidebar.locator('.error-note')).toHaveCount(0);
  await expect(page.locator('#risk-title')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('chart host element is mounted in the chart frame', async ({ page }) => {
  const { pageErrors } = await gotoCollectingErrors(page);
  // Stable selector: ChartCanvas.tsx renders <div ref={chartHost} className="chart-host">.
  const chartHost = page.locator('.chart-host');
  // Without candles the empty chart is hidden, but it stays mounted.
  await expect(chartHost).toBeAttached();
  await expect(chartHost).toHaveAttribute('aria-label', 'Market chart');
  expect(pageErrors).toEqual([]);
});

test('order ticket renders with SL off by default', async ({ page }) => {
  // The ticket's drawer opens from the topbar, which the setup screen covers without a bridge.
  const { pageErrors, consoleErrors } = await gotoWithStub(page);
  // The ticket lives in the slide-out drawer (closed by default) — open it.
  await openTradePanel(page);
  // The TV ticket renders with SL off by default (optional at placement)
  // and TP disabled; the price row exists but is inert without a quote.
  const ticket = page.locator('section.order-ticket');
  await expect(ticket).toBeVisible();
  await expect(page.getByLabel('Stop loss enabled')).not.toBeChecked();
  await expect(page.getByLabel('Take profit enabled')).not.toBeChecked();
  // No Order panel — its banner/checklist/commands surface is gone (owner).
  await expect(page.locator('.order-panel-card')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
  expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
});

test('shows the setup screen in place of the chart without the bridge', async ({ page }) => {
  const { pageErrors, consoleErrors } = await gotoCollectingErrors(page);
  // Runtime label and footer are gone from the UI (owner).
  await expect(page.locator('.runtime-label')).toHaveCount(0);
  await expect(page.locator('.app-footer')).toHaveCount(0);
  // Without a bridge the full-window setup screen stands in for the chart and its loader.
  const screen = setupScreen(page);
  await expect(screen).toBeVisible();
  const heading = screen.locator('.loading-message strong');
  await expect(heading).toHaveText('Connect MetaTrader 5');
  // The shared loader is the volume profile's loading animation.
  await expect(screen.locator('.loading-message canvas.loader')).toBeVisible();
  // Hit testing with text enabled detects canvases painted over the message.
  expect(await isTopmostAtCentre(heading)).toBe(true);
  // Without candles the chart chrome stays hidden behind the wait.
  await expectChartChrome(page, 'hidden');
  // The whole chart area is blank: heading (title and quotes) hidden, section background transparent.
  await expect(page.locator('.chart-section')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(pageErrors).toEqual([]);
  expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
});

// ── Drawer regression: fullscreen chart + slide-out right panel. The layout
// keeps the chart full-bleed under the 68px topbar and hides the trade panel
// (order ticket + Positions) behind the topbar "Panel" button — opening the
// drawer narrows the chart; at ≤900px widths the drawer overlays instead.

/** Chart-frame width, polled until two consecutive samples agree — i.e. the
 *  0.2s width transition has settled, without an arbitrary sleep. */
async function settledFrameWidth(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const width = (await page.locator('.chart-frame').boundingBox())?.width ?? -1;
        const stable = width === last;
        last = width;
        return stable;
      },
      { timeout: 5_000 },
    )
    .toBe(true);
  return last;
}

/** Opens the trade drawer from the topbar toggle, returning the toggle and the chart-frame width it started from. */
async function openDrawerFromTopbar(page: Page): Promise<{ toggle: Locator; closedWidth: number }> {
  const closedWidth = (await page.locator('.chart-frame').boundingBox())!.width;
  const toggle = page.getByLabel('Toggle trade panel');
  await toggle.click();
  return { toggle, closedWidth };
}

test.describe('drawer regression (fullscreen chart layout)', () => {
  // Fixed-width icon column on the left edge; permanent chrome, like the topbar.
  const TOOL_RAIL_PX = 52;
  // Fixed-width icon strip on the right edge; the trade drawer sits left of it.
  const SIDE_DRAWER_STRIP_PX = 52;
  // Gap between the chart frame and the side chrome.
  const SIDE_GAP_PX = 8;
  // Dashboard and section chrome that takes width off the viewport.
  const SECTION_CHROME_PX = 80;
  // Width of the trade drawer when open.
  const DRAWER_PX = 340;
  // Space the open drawer keeps off the right strip.
  const DRAWER_GAP_PX = 8;
  // Closed-state budget: section chrome, side gap, left tool rail and right strip.
  const CLOSED_FRAME_MIN_WIDTH = 1440 - SECTION_CHROME_PX - SIDE_GAP_PX - TOOL_RAIL_PX - SIDE_DRAWER_STRIP_PX;
  // Open-state dashboard padding: drawer, its gap to the strip, the chart gap, and the right strip (408px total).
  const OPEN_DASHBOARD_PADDING = `${DRAWER_PX + DRAWER_GAP_PX + SIDE_GAP_PX + SIDE_DRAWER_STRIP_PX}px`;

  // Fixed viewport: the width assertions below are calibrated for 1440px.
  test.use({ viewport: { width: 1440, height: 900 } });

  test('closed by default: toggle collapsed, panel hidden, chart frame full width', async ({ page }) => {
    const { pageErrors, consoleErrors } = await gotoCollectingErrors(page);
    const toggle = page.getByLabel('Toggle trade panel');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('aside.trade-panel')).toBeHidden();
    const frame = await page.locator('.chart-frame').boundingBox();
    // Full-bleed chart: only the dashboard/section chrome (~74px measured),
    // the 8px side gap, the fixed 52px tool rail on the left, and the fixed
    // 52px icon strip on the right (both permanent chrome, like the topbar)
    // take width off the viewport when the drawer is closed.
    expect(frame!.width).toBeGreaterThanOrEqual(CLOSED_FRAME_MIN_WIDTH);
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });

  test('opening the drawer shows the panel and narrows the chart frame', async ({ page }) => {
    // The toggle lives in the topbar, so the page needs a chart behind the stub, not the setup screen.
    const { pageErrors, consoleErrors } = await gotoWithStub(page);
    const { toggle, closedWidth } = await openDrawerFromTopbar(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The dashboard reserves the drawer's space off the panel's own open class.
    await expect(page.locator('main.dashboard')).toHaveCSS('padding-right', OPEN_DASHBOARD_PADDING);
    await expect(page.locator('aside.trade-panel')).toBeVisible();
    const openWidth = await settledFrameWidth(page);
    // Opening adds 408px dashboard padding (340px panel + 8px drawer gap + 8px gap + 52px
    // right strip) — the chart must give up at least 300px of its width.
    expect(closedWidth - openWidth).toBeGreaterThanOrEqual(300);
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });

  test('closing the drawer hides the panel and restores the full-width chart frame', async ({ page }) => {
    const { pageErrors, consoleErrors } = await gotoWithStub(page);
    const { toggle, closedWidth } = await openDrawerFromTopbar(page);
    await expect(page.locator('aside.trade-panel')).toBeVisible();
    await settledFrameWidth(page);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('aside.trade-panel')).toBeHidden();
    const restoredWidth = await settledFrameWidth(page);
    // Poll-again semantics: the frame comes back to its closed width.
    expect(Math.abs(restoredWidth - closedWidth)).toBeLessThanOrEqual(2);
    // Same closed-state chrome budget as above: section chrome + 8px gap + left rail + right strip.
    expect(restoredWidth).toBeGreaterThanOrEqual(CLOSED_FRAME_MIN_WIDTH);
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });
});

test.describe('portfolio card overflow regression', () => {
  // 690px viewport: the narrow window where the 330px drawer used to clip its
  // position rows at the screen edge (nowrap values sized the row to ~380px).
  test.use({ viewport: { width: 690, height: 620 } });

  test('long index position values wrap and stay inside the drawer', async ({ page }) => {
    const { pageErrors, consoleErrors } = await gotoWithStub(page, {
      responses: { get_portfolio_snapshot: longIndexPortfolioSnapshot(STUB_NOW) },
    });
    await openTradePanel(page);
    const row = page.locator('.portfolio-row');
    await expect(row).toBeVisible();
    // Neither the row nor the drawer may grow wider than its own box.
    const sizes = await page.evaluate(() => {
      const rowEl = document.querySelector('.portfolio-row') as HTMLElement;
      const panelEl = document.querySelector('.trade-panel') as HTMLElement;
      return {
        rowScroll: rowEl.scrollWidth,
        rowWidth: rowEl.getBoundingClientRect().width,
        panelScroll: panelEl.scrollWidth,
        panelWidth: panelEl.getBoundingClientRect().width,
      };
    });
    expect(sizes.rowScroll).toBeLessThanOrEqual(sizes.rowWidth + 1);
    expect(sizes.panelScroll).toBeLessThanOrEqual(sizes.panelWidth + 1);
    // And no value is ellipsized away — the full string must stay rendered.
    await expect(row).toContainText(
      /P\/L\s*80\.68 USD\s*Price\s*30375\.67\s*SL\s*30355\.63\s*TP\s*30385\.99\s*Swap\s*0\.00 USD/,
    );
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });
});

test('chart chrome nests the market dot inside the OHLC legend, after its text', async ({ page }) => {
  // The dot belongs to a rendered chart, so load one: a connected stub serves the candles.
  const { consoleErrors } = await gotoWithStub(page);
  await expect(page.locator('.chart-legend')).toHaveAttribute('aria-label', 'Candle OHLC');
  // Exactly two spans, and the dot is the last of them, so the text comes first.
  await expect(page.locator('.chart-legend > span')).toHaveCount(2);
  const dot = page.locator('.chart-legend > span:last-child');
  await expect(dot).toHaveClass(/chart-market-dot/);
  await expect(dot).toHaveAttribute('role', 'status');
  // The stub reports EURUSD's session as open.
  await expect(dot).toHaveAttribute('aria-label', 'Market open');
  // The dot only shows once the stub's candles have rendered a chart.
  await expect(dot).toBeVisible();
  // With candles the waiting state is gone: the chart chrome is back on screen.
  await expectChartChrome(page, 'visible');
  expect(await isTopmostAtCentre(dot)).toBe(true);
  expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
});

test('the chart paints when the webview reports the invalid language tag "C" (Linux WebKitGTK)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'language', { get: () => 'C' });
    Object.defineProperty(Navigator.prototype, 'languages', { get: () => ['C'] });
  });
  const { pageErrors } = await gotoWithStub(page);
  await expectChartChrome(page, 'visible');
  await expect.poll(() => page.evaluate(() => window.__chartTest?.data().length ?? 0)).toBeGreaterThan(0);
  expect(pageErrors).toEqual([]);
});

test.describe('tool rail', () => {
  test('the rail keeps its thirteen entries, ending with remove; menus start closed', async ({ page }) => {
    const { pageErrors, consoleErrors } = await gotoWithStub(page);
    const buttons = page.locator('.tool-rail .tool-rail-btn');
    await expect(buttons).toHaveCount(13);
    await expect(buttons.nth(0)).toHaveAttribute('aria-label', 'Pointer tools');
    await expect(buttons.nth(1)).toHaveAttribute('aria-label', 'Trend line tools');
    await expect(buttons.nth(2)).toHaveAttribute('aria-label', 'Fibonacci and Gann tools');
    await expect(buttons.nth(3)).toHaveAttribute('aria-label', 'Forecasting and measuring tools');
    await expect(buttons.nth(4)).toHaveAttribute('aria-label', 'Brushes, arrows and shapes');
    await expect(buttons.nth(5)).toHaveAttribute('aria-label', 'Text and notes');
    await expect(buttons.nth(6)).toHaveAttribute('aria-label', 'Measure');
    await expect(buttons.nth(7)).toHaveAttribute('aria-label', 'Zoom in');
    await expect(buttons.nth(8)).toHaveAttribute('aria-label', 'Magnet');
    await expect(buttons.nth(9)).toHaveAttribute('aria-label', 'Stay in drawing mode');
    await expect(buttons.nth(10)).toHaveAttribute('aria-label', 'Lock');
    await expect(buttons.nth(11)).toHaveAttribute('aria-label', 'Hide');
    await expect(buttons.nth(12)).toHaveAttribute('aria-label', 'Remove objects');
    // The Zoom out control follows the Zoom in tool and stands only while the chart can step a zoom back,
    // so before any zoom the thirteen buttons above are all the rail holds.
    const zoomOut = page.locator('.tool-rail').getByRole('button', { name: 'Zoom out', exact: true });
    await expect(zoomOut).toHaveCount(0);
    // The magnet opens the rail's section of non-tool entries: the magnet, the stay-in-drawing switch, the lock
    // and the hide. The remove objects entry stands behind a separator of its own at the rail's end.
    await expect(page.locator('.tool-rail > :nth-last-child(7)')).toHaveClass('tool-rail-sep');
    await expect(page.locator('.tool-rail > :nth-last-child(6)')).toHaveAttribute('data-tool-group', 'magnet');
    await expect(page.locator('.tool-rail > :nth-last-child(5)')).toHaveAttribute('data-tool-group', 'keep-drawing');
    await expect(page.locator('.tool-rail > :nth-last-child(4)')).toHaveAttribute('data-tool-group', 'lock');
    await expect(page.locator('.tool-rail > :nth-last-child(3)')).toHaveAttribute('data-tool-group', 'hide');
    await expect(page.locator('.tool-rail > :nth-last-child(2)')).toHaveClass('tool-rail-sep');
    await expect(page.locator('.tool-rail > :last-child')).toHaveAttribute('data-tool-group', 'remove');
    await expect(page.locator('.tool-rail > .tool-rail-sep')).toHaveCount(4);
    // Measure and the zoom place no drawing, so a separator parts them from the drawing groups above.
    const measureSeparator = page.locator('.tool-rail > [data-tool-group="text-notes"] + .tool-rail-sep');
    await expect(measureSeparator).toHaveCount(1);
    await expect(page.locator('.tool-rail > .tool-rail-sep + [aria-label="Measure"]')).toHaveCount(1);
    // The pointer group's head shows the active tool — the arrow pointer here.
    await expect(buttons.nth(0)).toHaveClass(/active/);
    await expect(buttons.nth(0).locator('.drawing-tool-icon')).toHaveAttribute('data-icon', 'arrow');
    const arrow = page.locator('[data-tool-group="pointers"] .tool-rail-arrow');
    await expect(arrow).toHaveAttribute('aria-expanded', 'false');
    await expect(buttons.nth(0)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.tool-flyout')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });

  test('the forecasting and measuring flyout shows its three sections and its tools in order', async ({ page }) => {
    const { pageErrors, consoleErrors } = await gotoWithStub(page);
    const flyout = await openRailFlyout(page, FORECAST_MEASURE_RAIL_GROUP);
    await expect(flyout.locator('.tool-flyout-section-header')).toHaveText([
      'Forecasting',
      'Volume-based',
      'Measurers',
    ]);
    await expect(flyout.locator('.tool-flyout-label')).toHaveText([
      'Long position',
      'Short position',
      'Position forecast',
      'Bars pattern',
      'Ghost feed',
      'Sector',
      'Anchored VWAP',
      'Anchored volume profile',
      'Fixed range volume profile',
      'Price range',
      'Date range',
      'Date and price range',
    ]);
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors(consoleErrors)).toEqual([]);
  });

  test('Escape cancels the active profile tool and keyboard focus stays accessible', async ({ page }) => {
    const { pageErrors } = await gotoWithStub(page);
    const pointer = page.getByRole('button', { name: 'Pointer tools', exact: true });
    await pickRailTool(page, FORECAST_MEASURE_RAIL_GROUP, 'Fixed range volume profile');
    const forecastGroupHead = railGroupHead(page, FORECAST_MEASURE_RAIL_GROUP.id);
    await expect(forecastGroupHead).toHaveClass(/active/);
    await expect(pointer).not.toHaveClass(/active/);
    await forecastGroupHead.focus();
    await page.keyboard.press('Escape');
    await expect(pointer).toHaveClass(/active/);
    expect(pageErrors).toEqual([]);
  });
});

test('the market dot follows the bridge from a bind error through connecting to a reported session', async ({
  page,
}) => {
  await gotoWithStub(page);
  const dot = page.locator('.chart-market-dot');
  await expect(dot).toHaveAttribute('aria-label', 'Market open');
  await pushEvent(page, 'bridge-status', {
    state: 'protocol_error',
    message: 'bridge bind failed: Address already in use; retrying in 1s',
  });
  // A refused connection cannot report a session: the dot is unknown and names the error.
  await expect(dot).toHaveClass(/chart-market-unknown/);
  await expect(dot).toHaveAttribute('aria-label', 'Market status unknown: MT5 connection error');
  await expect(dot).toHaveAttribute('title', 'Market status unknown: MT5 connection error');
  await pushEvent(page, 'bridge-status', {
    state: 'connecting',
    message: 'Waiting for MT5 bridge to connect.',
  });
  await expect(dot).toHaveAttribute('aria-label', 'Market status unknown: MT5 connecting');
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    supportedTimeframes: ['M1'],
    message: 'Bridge connected.',
    marketSession: { symbol: 'EURUSD', isOpen: true, tradeMode: 4, serverTimeMs: STUB_NOW },
  });
  await expect(dot).toHaveClass(/chart-market-open/);
  await expect(dot).toHaveAttribute('aria-label', 'Market open');
});

test('an outdated MT5 bridge shows the update instructions while waiting for data', async ({ page }) => {
  const message =
    'App requires MT5 bridge version 1.002, but installed bridge version is 0.6.0. Update and reattach BetterChartsBridge in MT5.';
  await gotoWithStub(page, {
    responses: {
      get_bridge_status: { state: 'protocol_error', message },
      get_market_snapshot: { complete: false, candles: [] },
    },
  });
  // No chart yet: the setup screen stands where the chart would be, and the notice keeps the refusal.
  await expect(setupScreen(page)).toBeVisible();
  await expect(page.getByText('Connect MetaTrader 5', { exact: true })).toBeVisible();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
});
