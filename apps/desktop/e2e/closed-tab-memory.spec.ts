import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { closeTabDialog, pickInSearch, tabList } from './helpers/chartTabsPage';
import { layoutMenu, openLayoutMenu } from './helpers/chartLayoutMenuPage';
import { openRangeChart, RANGE_LABEL, REBUILT_FEED } from './helpers/rangeChart';
import { chooseTypedInterval } from './helpers/tickChartPage';
import { listenerCount } from './helpers/tauriStub';

/** The host events a chart subscribes to, whose live listeners a closed tab leaves at the count it found. */
const HOST_EVENTS = ['indicator-series', 'market-snapshot', 'chart-tick-bars'] as const;

/** The symbol the tab under test opens, and the four-chart layout it then draws. */
const SECOND_TAB_SYMBOL = 'EURUSD';
const FOUR_COLUMN_LAYOUT = '4 columns';

/** The chart panes a four-column layout draws, one chart each. */
const CHART_PANE = '.chart-pane';
const FOUR_CHART_PANES = 4;

/** The canvases the page no longer shows, which only a chart nobody released still holds. */
const CANVAS_PROTOTYPE = 'HTMLCanvasElement.prototype';
const CANVAS_OBJECT_GROUP = 'closed-tab-canvases';
const DETACHED_CANVAS_COUNT = 'function () { return this.filter((canvas) => !canvas.isConnected).length; }';

/** A CDP session that can see the browser's own canvases, attached to the page's DOM or not. */
async function openCanvasProbe(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  return cdp;
}

/** The count a CDP call answered by value, whose protocol type carries that value opaquely. */
function numberOf(remote: { readonly value?: unknown }): number {
  if (typeof remote.value !== 'number') {
    throw new Error(`CDP answered the canvas count with ${JSON.stringify(remote.value)}`);
  }
  return remote.value;
}

/** How many canvases the page still holds without showing them, collected garbage included. */
async function detachedCanvasCount(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  const prototype = await cdp.send('Runtime.evaluate', {
    expression: CANVAS_PROTOTYPE,
    objectGroup: CANVAS_OBJECT_GROUP,
  });
  const { objectId } = prototype.result;
  if (objectId === undefined) {
    throw new Error('The page has no HTMLCanvasElement prototype to count canvases on');
  }
  const { objects } = await cdp.send('Runtime.queryObjects', {
    prototypeObjectId: objectId,
    objectGroup: CANVAS_OBJECT_GROUP,
  });
  try {
    const counted = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: DETACHED_CANVAS_COUNT,
      returnByValue: true,
    });
    return numberOf(counted.result);
  } finally {
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup: CANVAS_OBJECT_GROUP });
  }
}

/** The live listener count of every host event a chart subscribes to. */
async function hostListenerCounts(page: Page): Promise<Record<string, number>> {
  const entries = await Promise.all(
    HOST_EVENTS.map(async (event): Promise<[string, number]> => [event, await listenerCount(page, event)]),
  );
  return Object.fromEntries(entries);
}

/** Opens a second tab on the symbol under test and waits until the tab bar shows both tabs. */
async function openSecondTab(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await pickInSearch(page, SECOND_TAB_SYMBOL);
  await expect(tabList(page).getByRole('tab')).toHaveCount(2);
}

/** Picks the four-column layout from the chart layout menu and leaves the menu. */
async function chooseFourColumnLayout(page: Page): Promise<void> {
  await openLayoutMenu(page);
  await layoutMenu(page).getByRole('menuitemradio', { name: FOUR_COLUMN_LAYOUT }).click();
  await page.keyboard.press('Escape');
}

/** Whether the layout has drawn a chart canvas in each of its four panes. */
async function fourPanesDrawn(page: Page): Promise<boolean> {
  const panes = await page.locator(CHART_PANE).count();
  if (panes !== FOUR_CHART_PANES) {
    return false;
  }
  return (await page.locator(`${CHART_PANE} canvas`).count()) >= FOUR_CHART_PANES;
}

/** Closes the tab the bar shows last, answering the question a close asks. */
async function closeLastTab(page: Page): Promise<void> {
  await tabList(page)
    .getByRole('button', { name: /^Close / })
    .last()
    .click();
  await closeTabDialog(page).getByRole('button', { name: 'Close tab' }).click();
  await expect(tabList(page).getByRole('tab')).toHaveCount(1);
}

test('a closed four-chart tab releases its canvases and its host listeners', async ({ page }) => {
  await openRangeChart(page, REBUILT_FEED);
  const listenersBefore = await hostListenerCounts(page);
  const cdp = await openCanvasProbe(page);
  await openSecondTab(page);
  await chooseTypedInterval(page, RANGE_LABEL);
  await chooseFourColumnLayout(page);
  await expect.poll(() => fourPanesDrawn(page)).toBe(true);
  await closeLastTab(page);
  // Every try collects the garbage that releasing the closed tab's charts leaves behind.
  await expect.poll(() => detachedCanvasCount(cdp), { timeout: 20_000 }).toBe(0);
  await expect.poll(() => hostListenerCounts(page)).toEqual(listenersBefore);
});
