import { chromium, devices, type Page } from '@playwright/test';

/** The test's `baseURL` to navigate on, and the device pixel ratio the browser is launched at. */
export interface DeviceScaleBrowserOptions {
  baseURL: string | undefined;
  deviceScaleFactor: number;
}

/**
 * Runs `run` against the page of a browser launched at `deviceScaleFactor`, and closes that browser
 * afterwards. Playwright's emulated deviceScaleFactor alone leaves the canvas bitmaps at 1x (the
 * device-pixel-content-box observer reports unscaled sizes), so the browser itself is launched at
 * the ratio as well. That launch flag cannot be set per describe group, so a spec reading
 * device-pixel canvases opens a browser of its own.
 */
export async function withDeviceScaleBrowser(
  { baseURL, deviceScaleFactor }: DeviceScaleBrowserOptions,
  run: (page: Page) => Promise<void>,
): Promise<void> {
  const browser = await chromium.launch({
    args: deviceScaleFactor === 1 ? [] : [`--force-device-scale-factor=${deviceScaleFactor}`],
  });
  try {
    const context = await browser.newContext({ ...devices['Desktop Chrome'], baseURL, deviceScaleFactor });
    await run(await context.newPage());
  } finally {
    await browser.close();
  }
}
