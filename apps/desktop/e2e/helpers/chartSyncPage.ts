import { expect, type Page } from '@playwright/test';
import type { PointerReadout } from '../../src/features/chart/engine/legend/pointerReadoutPrimitive';
import { layoutMenu, openLayoutMenu, syncSwitch } from './chartLayoutMenuPage';

/** What one chart's test hook reports of its pointer readout and pane size, which the page tests read. */
export interface ChartPointerProbe {
  pointerReadout(): PointerReadout | null;
  priceScale(): { readonly axisWidth: number; readonly paneHeight: number };
}

/** One chart's pane as laid out on the page, in page CSS px. */
export interface PagePane {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The bar times, in UTC seconds, of the chart the window created at `index`. */
export async function chartBarTimesOf(page: Page, index: number): Promise<number[]> {
  return page.evaluate((chartIndex) => {
    const probes =
      (window as unknown as { __chartTests?: { data: () => readonly { time: number }[] }[] }).__chartTests ?? [];
    return (probes[chartIndex]?.data() ?? []).map((bar) => bar.time);
  }, index);
}

/** The chart host origin and pane size of the chart the window created at `index`. */
export async function chartPaneOf(page: Page, index: number): Promise<PagePane> {
  const host = await page.locator('.chart-host').nth(index).boundingBox();
  if (host === null) {
    throw new Error(`Chart ${index + 1} has no host box to measure.`);
  }
  const scale = await page.evaluate((chartIndex) => {
    const probes = (window as unknown as { __chartTests?: ChartPointerProbe[] }).__chartTests ?? [];
    return probes[chartIndex]?.priceScale() ?? { axisWidth: 0, paneHeight: 0 };
  }, index);
  return { left: host.x, top: host.y, width: host.width - scale.axisWidth, height: scale.paneHeight };
}

/** Sets the sync switch `name` to `on` through the layout menu, leaving the menu closed. */
export async function setSyncSwitch(page: Page, name: string, on: 'on' | 'off'): Promise<void> {
  await openLayoutMenu(page);
  const control = syncSwitch(page, name);
  const askedChecked = on === 'on' ? 'true' : 'false';
  if ((await control.getAttribute('aria-checked')) !== askedChecked) {
    await control.click();
  }
  await expect(control).toHaveAttribute('aria-checked', askedChecked);
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);
}
