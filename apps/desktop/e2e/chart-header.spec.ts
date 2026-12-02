import { expect, test, type Page } from '@playwright/test';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch } from './helpers/panel';
import { brokerSymbolFixture, gotoWithStub, pushEvent } from './helpers/tauriStub';

const timeframeGroup = (page: Page) => page.getByRole('group', { name: 'Chart timeframe' });

const timeframeButtons = (page: Page) => timeframeGroup(page).getByRole('button');

const buttonBounds = (page: Page) =>
  timeframeButtons(page).evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );

test('timeframe buttons size to their labels and selection preserves their layout', async ({ page }) => {
  await gotoWithStub(page);
  // Larger system text widens every label, and each button follows its own.
  await page.addStyleTag({ content: '.timeframe-tabs button { font-size: 14px; }' });
  const tabs = timeframeGroup(page);
  await expect(tabs.getByRole('button', { name: '15m', exact: true })).toBeEnabled();
  const initial = await buttonBounds(page);
  expect(new Set(initial.map((button) => button.width)).size).toBeGreaterThan(1);
  // The bold active label must not widen its button, so a click never moves its neighbours.
  for (const label of ['15m', '1m']) {
    await tabs.getByRole('button', { name: label, exact: true }).click();
    await expect(tabs.locator('[aria-pressed="true"]')).toHaveText(label);
    expect(await buttonBounds(page)).toEqual(initial);
  }
});

test('each timeframe button is as wide as its own label, never clipping it', async ({ page }) => {
  await gotoWithStub(page);
  await expect(timeframeButtons(page)).toHaveText(['1m', '5m', '15m', '1H', '4H', '1D', '1M']);
  const widthOf = async (label: string) =>
    (await timeframeGroup(page).getByRole('button', { name: label, exact: true }).boundingBox())!.width;
  // A two-glyph label takes a narrower button than a three-glyph one.
  expect(await widthOf('1m')).toBeLessThan(await widthOf('15m'));
  const fits = await timeframeButtons(page).evaluateAll((elements) =>
    elements.map((element) => element.scrollWidth <= element.clientWidth),
  );
  expect(fits.every(Boolean)).toBe(true);
});

test('chart title shows current broker description and updates it without changing the symbol', async ({ page }) => {
  await gotoWithStub(page);
  const title = page.locator('.chart-heading h1');
  const description = page.locator('.chart-symbol-description');
  await expect(title).toHaveText('EURUSD');
  await expect(description).toHaveCount(0);

  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'));
  await expect(description).toHaveText('Euro vs US Dollar');
  const titleBounds = await title.boundingBox();
  const descriptionBounds = await description.boundingBox();
  expect(titleBounds).not.toBeNull();
  expect(descriptionBounds).not.toBeNull();
  expect(descriptionBounds!.x).toBeGreaterThanOrEqual(titleBounds!.x + titleBounds!.width);
  const styles = await description.evaluate((element) => ({
    fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
    titleFontSize: Number.parseFloat(getComputedStyle(document.querySelector('.chart-heading h1')!).fontSize),
    color: getComputedStyle(element).color,
    paletteColor: getComputedStyle(document.documentElement).getPropertyValue('--color-muted-strong').trim(),
  }));
  expect(styles.fontSize).toBeLessThan(styles.titleFontSize);
  expect(styles.paletteColor).toBe('#8b99ad');
  expect(styles.color).toBe('rgb(139, 153, 173)');

  await pushEvent(page, 'symbol-info', brokerSymbolFixture('GBPUSD', 'Pound vs US Dollar'));
  await expect(description).toHaveText('Euro vs US Dollar');
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro / US Dollar'));
  await expect(description).toHaveText('Euro / US Dollar');
  await expect(title).toHaveText('EURUSD');
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', ''));
  await expect(description).toHaveCount(0);
});

test('bid, spread and ask cards are vertically centred on the symbol title', async ({ page }) => {
  await gotoWithStub(page);
  const title = page.locator('.chart-heading h1');
  const cards = page.locator('.chart-heading .quote-cards > div');
  await expect(title).toHaveText('EURUSD');
  await expect(cards).toHaveCount(3);
  const centreY = async (box: ReturnType<typeof page.locator>) => {
    const bounds = await box.boundingBox();
    expect(bounds).not.toBeNull();
    return bounds!.y + bounds!.height / 2;
  };
  const titleCentre = await centreY(title);
  for (let index = 0; index < 3; index += 1) {
    expect(Math.abs((await centreY(cards.nth(index))) - titleCentre)).toBeLessThanOrEqual(1);
  }
});

test('symbol selection hides the previous description while loading and shows the accepted symbol description', async ({
  page,
}) => {
  await gotoWithStub(page, { historyDelayMs: 900 });
  await expect(page.locator('.chart-heading h1')).toHaveText('EURUSD');
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'));
  await expect(page.locator('.chart-symbol-description')).toHaveText('Euro vs US Dollar');

  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, 'NAS100', [brokerSymbolFixture('NAS100', 'US Tech 100')]);
  await chooseSearchResult(dialog, 'NAS100');
  await expect(page.locator('.chart-heading h1')).toHaveText('Loading symbol…');
  await expect(page.locator('.chart-symbol-description')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button').first()).toBeDisabled();
  await expect(page.locator('.chart-heading h1')).toHaveText('NAS100');
  await expect(page.locator('.chart-symbol-description')).toHaveText('US Tech 100');
  await expect(page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button').first()).toBeEnabled();
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Stale Euro description'));
  await expect(page.locator('.chart-symbol-description')).toHaveText('US Tech 100');
});
