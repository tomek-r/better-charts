import { expect, test } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';

test('field stores isolate updates and skip notifications for unchanged fields', async ({ page }) => {
  await gotoHarness(page);
  await page.evaluate(async () => {
    const harness = await (window as unknown as HarnessWindow).__E2E_HARNESS__.fieldStore();
    harness.mountFieldStoreHarness();
  });

  await expect(page.getByTestId('first-counter')).toHaveText('0');
  await expect(page.getByTestId('second-counter')).toHaveText('10');
  await test.step('Sizing commands use current draft before rerender', async () => {
    await page.getByTestId('run-sizing-commands').click();
    await expect(page.getByTestId('sizing-command-result')).toHaveText('100:units:');
  });
  await page.getByTestId('first-counter').click();
  await expect(page.getByTestId('first-counter')).toHaveText('1');
  await expect(page.getByTestId('second-counter')).toHaveText('10');
  expect(
    await page.evaluate(
      () => (window as unknown as { __fieldStoreNotifications: { first: number } }).__fieldStoreNotifications.first,
    ),
  ).toBe(1);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __fieldStoreSetterMetrics: { writerRenders: number } }).__fieldStoreSetterMetrics
          .writerRenders,
    ),
  ).toBe(1);

  await page.getByTestId('rerender-writer').click();
  await expect(page.getByTestId('rerender-writer')).toHaveText('1');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __fieldStoreSetterMetrics: { writerRenders: number; stableAcrossRenders: boolean } })
          .__fieldStoreSetterMetrics,
    ),
  ).toEqual({ writerRenders: 2, stableAcrossRenders: true });

  await page.getByTestId('write-only-counter').click();
  await expect(page.getByTestId('first-counter')).toHaveText('2');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __fieldStoreSetterMetrics: { writerRenders: number } }).__fieldStoreSetterMetrics
          .writerRenders,
    ),
  ).toBe(2);

  await page.getByTestId('second-counter').click();
  await expect(page.getByTestId('second-counter')).toHaveText('11');
  await expect(page.getByTestId('first-counter')).toHaveText('2');
  expect(
    await page.evaluate(
      () => (window as unknown as { __fieldStoreNotifications: { second: number } }).__fieldStoreNotifications.second,
    ),
  ).toBe(1);
  await page.evaluate(async () => {
    const harness = await (window as unknown as HarnessWindow).__E2E_HARNESS__.fieldStore();
    harness.unmountFieldStoreHarness();
  });
});
