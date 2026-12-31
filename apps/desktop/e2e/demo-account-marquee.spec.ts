import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoErrors, gotoWithStub, pushEvent } from './helpers/tauriStub';

/** Only the fields the notice's source reads; the bridge normalizer fills the rest. */
const DEMO_ACCOUNT = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  accountTradeMode: 0,
  accountTradeModeName: 'demo',
  currency: 'USD',
  currencyDigits: 2,
};

/** The same account in the other trade modes the badge and the notice both read. */
const REAL_ACCOUNT_OVERRIDES = { accountTradeMode: 2, accountTradeModeName: 'real' };
const CONTEST_ACCOUNT_OVERRIDES = { accountTradeMode: 1, accountTradeModeName: 'contest' };

/** The strip's sentences in reading order, as the static copy and the assistive-tech copy must carry them. */
const NOTICE_SENTENCES = [
  'Demo account. No real money is involved.',
  "Orders here use your broker's demo funds.",
  'Switch to a real account in MT5 to trade live.',
];
const READABLE_NOTICE = NOTICE_SENTENCES.join(' ');
const STRIP_HEIGHT = 14;
/** The bar's own height, which the feature must leave exactly as it was. */
const TOP_BAR_HEIGHT = 68;
/** How far a centred copy's midpoint may sit from the strip's midpoint, in CSS pixels. */
const CENTER_TOLERANCE = 2;

const noticeStrip = (page: Page): Locator => page.locator('.demo-notice');

const columnGap = (copy: Locator): Promise<number> =>
  copy.evaluate((element) => Number.parseFloat(getComputedStyle(element).columnGap));

/** The notice's copy rests centred in the strip instead of sliding across it. */
async function expectCenteredInStrip(centred: Locator, strip: Locator): Promise<void> {
  const centredBox = (await centred.boundingBox())!;
  const band = (await strip.boundingBox())!;
  const midpointOffset = Math.abs(centredBox.x + centredBox.width / 2 - (band.x + band.width / 2));
  expect(midpointOffset).toBeLessThanOrEqual(CENTER_TOLERANCE);
}

/** The one decorative copy of the notice: all three sentences share a single element that never moves. */
async function expectOneStaticNotice(strip: Locator): Promise<Locator> {
  const copy = strip.locator('[aria-hidden="true"]');
  await expect(copy).toHaveCount(1);
  // The sentences sit in one row, in order, spaced by the gap and nothing else.
  await expect(copy.locator('.demo-notice-sentence')).toHaveText(NOTICE_SENTENCES);
  await expect(copy).toHaveCSS('white-space', 'nowrap');
  await expect(copy).toHaveCSS('font-size', '10px');
  await expect(copy).toHaveCSS('animation-name', 'none');
  // The compositor has nothing to wake for: nothing runs on the copy while a demo account is shown.
  expect(await copy.evaluate((element) => element.getAnimations().length)).toBe(0);
  return copy;
}

/** The one-sentence states (narrow window, reduced motion): the first sentence alone, centred in the strip. */
async function expectFirstSentenceCentered(strip: Locator): Promise<void> {
  const sentences = strip.locator('[aria-hidden="true"] .demo-notice-sentence');
  await expect(sentences).toHaveText(NOTICE_SENTENCES);
  await expect(sentences.nth(0)).toBeVisible();
  await expect(sentences.nth(1)).toBeHidden();
  await expect(sentences.nth(2)).toBeHidden();
  await expectCenteredInStrip(sentences.nth(0), strip);
}

// The owner's feedback: the strip overlays the bar instead of reserving a band in it, so the notice
// arriving with the first account snapshot may move neither the bar nor the chart below it.
test('a demo account shows a static centered notice inside the top bar', async ({ page }) => {
  const collected = await gotoWithStub(page);
  const strip = noticeStrip(page);
  await expect(strip).toBeVisible();
  await expect(strip).toHaveCSS('position', 'absolute');
  // Chrome, not a control: clicks and the keyboard pass through the strip.
  await expect(strip).toHaveCSS('pointer-events', 'none');
  // Assistive tech reads the three sentences once, in order; the visible copy beside it is decoration.
  await expect(strip.locator('.demo-notice-readable')).toHaveText(READABLE_NOTICE);
  const copy = await expectOneStaticNotice(strip);
  await expect(strip.locator('a, button, input, select, textarea, [tabindex]')).toHaveCount(0);
  const bar = (await page.locator('header.topbar').boundingBox())!;
  const band = (await strip.boundingBox())!;
  expect(band.width).toBe(bar.width);
  expect(band.height).toBe(STRIP_HEIGHT);
  // Anchored to the bar's bottom edge, inside the bar rather than below it.
  expect(Math.abs(band.y + band.height - (bar.y + bar.height))).toBeLessThanOrEqual(1);
  await expectCenteredInStrip(copy, strip);
  // And there it stays clear of the bar's controls, so it can never cover a click target.
  const actions = (await page.locator('.topbar-actions').boundingBox())!;
  expect(actions.y + actions.height).toBeLessThanOrEqual(band.y);
  expectNoErrors(collected);
});

// The owner's window: the strip is far wider than the sentence row, so nothing is repeated into a
// track that spans the window and everything still fits in one centred row.
test('at a 2000px wide window all three sentences sit centred in one static copy', async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 900 });
  await gotoWithStub(page);
  const strip = noticeStrip(page);
  await expect(strip).toBeVisible();
  const copy = await expectOneStaticNotice(strip);
  const band = (await strip.boundingBox())!;
  expect(band.width).toBeGreaterThan(1900);
  // Sentences sit on one row behind a clamped gap, not a track repeated until it fills the window.
  expect(await columnGap(copy)).toBe(120);
  await expect(strip.locator('.demo-notice-text')).toHaveCount(1);
  const sentences = copy.locator('.demo-notice-sentence');
  await expect(sentences.nth(0)).toBeVisible();
  await expect(sentences.nth(1)).toBeVisible();
  await expect(sentences.nth(2)).toBeVisible();
  await expectCenteredInStrip(copy, strip);
});

// A narrow window keeps the first sentence only: the follow-on sentences would run past the strip's
// edges, and the one that stays still rests centred.
test('at a 700px wide window only the first sentence stays, centred', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await gotoWithStub(page);
  const strip = noticeStrip(page);
  await expect(strip).toBeVisible();
  await expectOneStaticNotice(strip);
  await expectFirstSentenceCentered(strip);
});

test('the strip takes no layout space for a real or a demo account', async ({ page }) => {
  const collected = await gotoWithStub(page, { accountOverrides: REAL_ACCOUNT_OVERRIDES });
  await expect(page.locator('.topbar-actions .account-badge')).toHaveText(/Real$/);
  await expect(noticeStrip(page)).toHaveCount(0);
  const bar = page.locator('header.topbar');
  const barWithRealAccount = (await bar.boundingBox())!;
  const chartTopWithRealAccount = (await page.locator('.chart-section').boundingBox())!.y;
  // Nothing is reserved for the strip: the bar keeps its pre-feature height and no bottom padding.
  expect(barWithRealAccount.height).toBe(TOP_BAR_HEIGHT);
  await expect(bar).toHaveCSS('padding-bottom', '0px');
  // The badge and the notice read one source, so the same account turned demo brings the strip in.
  await pushEvent(page, 'account-snapshot', DEMO_ACCOUNT);
  const strip = noticeStrip(page);
  await expect(strip).toBeVisible();
  await expect(strip).toHaveCSS('position', 'absolute');
  const band = (await strip.boundingBox())!;
  expect(Math.abs(band.y + band.height - (barWithRealAccount.y + barWithRealAccount.height))).toBeLessThanOrEqual(1);
  expect((await bar.boundingBox())!.height).toBe(barWithRealAccount.height);
  expect((await page.locator('.chart-section').boundingBox())!.y).toBe(chartTopWithRealAccount);
  expectNoErrors(collected);
});

test('a contest account carries the same notice', async ({ page }) => {
  await gotoWithStub(page, { accountOverrides: CONTEST_ACCOUNT_OVERRIDES });
  await expect(page.locator('.topbar-actions .account-badge')).toHaveText(/Contest$/);
  await expect(noticeStrip(page)).toBeVisible();
});

test('the notice goes away when the bridge is not connected', async ({ page }) => {
  await gotoWithStub(page);
  await expect(noticeStrip(page)).toBeVisible();
  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'Bridge disconnected.' });
  await expect(noticeStrip(page)).toHaveCount(0);
});

test('reduced motion shows the first sentence only, static and centred', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoWithStub(page);
  const strip = noticeStrip(page);
  await expect(strip).toBeVisible();
  const copy = strip.locator('[aria-hidden="true"]');
  await expect(copy).toHaveCount(1);
  await expect(copy).toHaveCSS('animation-name', 'none');
  expect(await copy.evaluate((element) => element.getAnimations().length)).toBe(0);
  // The follow-on sentences are hidden, so the static strip never runs past its edge.
  await expectFirstSentenceCentered(strip);
});
