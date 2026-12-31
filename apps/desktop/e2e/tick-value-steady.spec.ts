import { expect, test, type Page } from '@playwright/test';
import { fillRiskDraft } from './helpers/orderReviewPage';
import { openTradePanel } from './helpers/panel';
import {
  brokerSymbolFixture,
  eurusdQuote,
  gotoWithStub,
  pushEvent,
  STUB_NOW,
  stubInvocations,
} from './helpers/tauriStub';

// Risk auto-sizing clears on every new price and answers a frame later, so the
// ticket's Tick value row must hold its last settled text instead of falling
// back to a dash while the next size is on its way.

const TICK_VALUE_ROW = 'section.order-ticket .ticket-tick-value';
/** A settled tick value: a number in the account currency. */
const SETTLED_TICK_VALUE = /^≈ [\d.]+ USD$/;
const EMPTY_TICK_VALUE = '≈ — USD';
/** The stub quote the risk draft is filled against. */
const QUOTE_BID = 1.0846;
const QUOTE_ASK = 1.085;
const QUOTE_STEP = 0.0001;
const QUOTE_COUNT = 12;
const QUOTE_GAP_MS = 60;
/** Long enough for the last projection and the 100 ms broker preview request it schedules. */
const SETTLING_MS = 300;

/** The instrument the app is given, so it can price the ticket's Tick value row. */
const EURUSD_SYMBOL_INFO = brokerSymbolFixture('EURUSD', 'Euro / US Dollar', {
  digits: 4,
  tickSize: '0.0001',
  pointSize: '0.0001',
});

type TickValueTexts = { __tickValueTexts__?: string[] };

/** A staged EURUSD risk draft whose native projection answers each new price. */
async function openProjectedRiskDraft(page: Page): Promise<void> {
  await gotoWithStub(page, { responses: { project_risk_preview: 'reactive' } });
  await openTradePanel(page);
  await fillRiskDraft(page);
  // The instrument arrives last: the draft is filled with the four-decimal prices the ticket
  // shows before any symbol data can reformat them.
  await pushEvent(page, 'symbol-info', EURUSD_SYMBOL_INFO);
  await expect(page.locator(TICK_VALUE_ROW)).toBeVisible();
}

/** Records the row's text at every ticket change, so a dash that shows for a single frame is caught. */
async function watchTickValueRow(page: Page): Promise<void> {
  await page.evaluate((selector) => {
    const texts: string[] = [];
    (window as unknown as TickValueTexts).__tickValueTexts__ = texts;
    const ticket = document.querySelector('section.order-ticket');
    if (ticket === null) {
      throw new Error('Expected the order ticket to be mounted');
    }
    const observer = new MutationObserver(() => {
      const row = document.querySelector(selector);
      if (row !== null) {
        texts.push(row.textContent ?? '');
      }
    });
    observer.observe(ticket, { childList: true, characterData: true, subtree: true });
  }, TICK_VALUE_ROW);
}

async function recordedTickValueTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as TickValueTexts).__tickValueTexts__ ?? []);
}

/** Live quotes walking bid and ask one price step at a time, as an active market delivers them. */
async function pushQuoteBurst(page: Page): Promise<void> {
  for (let step = 1; step <= QUOTE_COUNT; step += 1) {
    const bid = (QUOTE_BID + step * QUOTE_STEP).toFixed(4);
    const ask = (QUOTE_ASK + step * QUOTE_STEP).toFixed(4);
    await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + step * QUOTE_GAP_MS, bid, ask));
    await page.waitForTimeout(QUOTE_GAP_MS);
  }
}

async function projectionCount(page: Page): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((item) => item.cmd === 'project_risk_preview').length;
}

test('the tick value row holds its settled value through a burst of live quotes', async ({ page }) => {
  await openProjectedRiskDraft(page);
  const row = page.locator(TICK_VALUE_ROW);
  await expect(row).toHaveText(SETTLED_TICK_VALUE);
  const projectionsBefore = await projectionCount(page);
  await watchTickValueRow(page);

  await pushQuoteBurst(page);
  await page.waitForTimeout(SETTLING_MS);

  const recorded = await recordedTickValueTexts(page);
  expect(recorded.length).toBeGreaterThan(0);
  expect(recorded.filter((text) => text.includes('—'))).toEqual([]);
  await expect(row).toHaveText(SETTLED_TICK_VALUE);
  // Every price asked for a fresh sizing of the draft, so the burst really did refresh it.
  expect(await projectionCount(page)).toBeGreaterThan(projectionsBefore);
});

test('an unsizable risk amount keeps the dash through a burst of live quotes', async ({ page }) => {
  await openProjectedRiskDraft(page);
  await page.getByLabel('Risk amount').fill('0');
  const row = page.locator(TICK_VALUE_ROW);
  await expect(row).toHaveText(EMPTY_TICK_VALUE);
  await watchTickValueRow(page);

  await pushQuoteBurst(page);
  await page.waitForTimeout(SETTLING_MS);

  await expect(row).toHaveText(EMPTY_TICK_VALUE);
  const recorded = await recordedTickValueTexts(page);
  expect(recorded.length).toBeGreaterThan(0);
  expect(recorded.filter((text) => text !== EMPTY_TICK_VALUE)).toEqual([]);
});
