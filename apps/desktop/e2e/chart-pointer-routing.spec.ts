import { expect, test, type Page } from '@playwright/test';
import { gotoRiskBandStub } from './helpers/riskBandStub';
import { fillExitPrice, openTradePanel } from './helpers/panel';
import { seedOneClickTradingOn } from './helpers/oneClickTrading';
import {
  expectNoOrderCommand,
  readyWithTradingLines,
  sentOrderCommands,
  slLinePoint,
  slLineY,
  tradingLineGeometry,
} from './helpers/tradingLinesDesk';

/**
 * Pins how the chart host routes pointer, touch and key events to the trading gestures: aborting events
 * (pointercancel, lostpointercapture, touchcancel, a pointermove with no button, Escape) must never send an
 * execution command, and a release (pointerup, touchend) must send exactly one.
 */

/** The digits two readings of the stop loss line's height must agree on for the line to read as restored. */
const LINE_HEIGHT_DIGITS = 5;

/** Presses on the SL line and drags it down, leaving the button held. */
async function holdSlLineDrag(page: Page) {
  const { x, y } = await slLinePoint(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 24, { steps: 8 });
  return { x, y };
}
async function dispatchOnHost(page: Page, type: string, init: Record<string, unknown> = {}) {
  await page.locator('.chart-host').dispatchEvent(type, { pointerId: 1, ...init });
}
/** Dispatches a one-finger touch event on the chart host; end and cancel carry no active touches. */
async function dispatchTouch(
  page: Page,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
) {
  await page.evaluate(
    ({ type: eventType, x: clientX, y: clientY }) => {
      const host = document.querySelector('.chart-host')!;
      const touch = new Touch({ identifier: 1, target: host, clientX, clientY });
      const active = eventType === 'touchend' || eventType === 'touchcancel' ? [] : [touch];
      host.dispatchEvent(
        new TouchEvent(eventType, {
          bubbles: true,
          cancelable: true,
          touches: active,
          targetTouches: active,
          changedTouches: [touch],
        }),
      );
    },
    { type, x, y },
  );
}
async function dragSlLineByTouch(page: Page) {
  const { x, y } = await slLinePoint(page);
  await dispatchTouch(page, 'touchstart', x, y);
  await dispatchTouch(page, 'touchmove', x, y + 12);
  await dispatchTouch(page, 'touchmove', x, y + 24);
  return { x, y };
}

test.describe('trading line drag', () => {
  test('pointerup after a drag sends exactly one modification', async ({ page }) => {
    await readyWithTradingLines(page);
    await holdSlLineDrag(page);
    await page.mouse.up();
    await expect.poll(async () => (await sentOrderCommands(page)).length).toBe(1);
    expect(await sentOrderCommands(page)).toEqual(['modify_order']);
  });

  for (const abort of ['pointercancel', 'lostpointercapture'] as const) {
    test(`${abort} during a drag sends no command and restores the line`, async ({ page }) => {
      await readyWithTradingLines(page);
      const before = await slLineY(page);
      await holdSlLineDrag(page);
      await dispatchOnHost(page, abort);
      await page.mouse.up();
      await expectNoOrderCommand(page);
      await expect.poll(() => slLineY(page)).toBeCloseTo(before, LINE_HEIGHT_DIGITS);
    });
  }

  test('a pointermove with no button held ends the drag without a command', async ({ page }) => {
    await readyWithTradingLines(page);
    const { x, y } = await holdSlLineDrag(page);
    await dispatchOnHost(page, 'pointermove', { buttons: 0, clientX: x, clientY: y + 30 });
    await page.mouse.up();
    await expectNoOrderCommand(page);
  });

  test('touchend after a drag sends exactly one modification', async ({ page }) => {
    await readyWithTradingLines(page);
    const { x, y } = await dragSlLineByTouch(page);
    await dispatchTouch(page, 'touchend', x, y + 24);
    await expect.poll(async () => (await sentOrderCommands(page)).length).toBe(1);
    expect(await sentOrderCommands(page)).toEqual(['modify_order']);
  });

  test('touchcancel during a drag sends no command and restores the line', async ({ page }) => {
    await readyWithTradingLines(page);
    const before = await slLineY(page);
    const { x, y } = await dragSlLineByTouch(page);
    await dispatchTouch(page, 'touchcancel', x, y + 24);
    await expectNoOrderCommand(page);
    await expect.poll(() => slLineY(page)).toBeCloseTo(before, LINE_HEIGHT_DIGITS);
  });

  test('Escape during a touch drag sends no command', async ({ page }) => {
    await readyWithTradingLines(page);
    const { x, y } = await dragSlLineByTouch(page);
    await page.locator('.chart-host').focus();
    await page.keyboard.press('Escape');
    await dispatchTouch(page, 'touchend', x, y + 24);
    await expectNoOrderCommand(page);
  });
});

for (const action of ['close', 'cancel'] as const) {
  const command = action === 'close' ? 'close_position' : 'cancel_order';
  const chipOf = async (page: Page) =>
    (await tradingLineGeometry(page))[action === 'close' ? 'posCloses' : 'orderCancels'][0];

  test.describe(`${action} chip press`, () => {
    // The close chip asks for confirmation while one-click trading is off, so this suite
    // presses it with one-click trading on and measures the chip's own pointer routing.
    if (action === 'close') {
      test.beforeEach(async ({ page }) => {
        await seedOneClickTradingOn(page);
      });
    }

    test('pointerup on a still press sends exactly one command', async ({ page }) => {
      await readyWithTradingLines(page);
      const chip = await chipOf(page);
      await page.mouse.move(chip.x, chip.y);
      await page.mouse.down();
      expect(await sentOrderCommands(page)).toEqual([]);
      await page.mouse.up();
      await expect.poll(async () => await sentOrderCommands(page)).toEqual([command]);
    });

    for (const abort of ['pointercancel', 'lostpointercapture'] as const) {
      test(`${abort} before release sends no command`, async ({ page }) => {
        await readyWithTradingLines(page);
        const chip = await chipOf(page);
        await page.mouse.move(chip.x, chip.y);
        await page.mouse.down();
        await dispatchOnHost(page, abort);
        await page.mouse.up();
        await expectNoOrderCommand(page);
      });
    }

    test('Escape before release sends no command', async ({ page }) => {
      await readyWithTradingLines(page);
      const chip = await chipOf(page);
      await page.mouse.move(chip.x, chip.y);
      await page.mouse.down();
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expectNoOrderCommand(page);
    });

    test('a press dragged off the chip is abandoned', async ({ page }) => {
      await readyWithTradingLines(page);
      const chip = await chipOf(page);
      await page.mouse.move(chip.x, chip.y);
      await page.mouse.down();
      await page.mouse.move(chip.x - 40, chip.y - 40, { steps: 6 });
      await page.mouse.up();
      await expectNoOrderCommand(page);
    });

    test('touchend on a still press sends exactly one command', async ({ page }) => {
      await readyWithTradingLines(page);
      const chip = await chipOf(page);
      await dispatchTouch(page, 'touchstart', chip.x, chip.y);
      await dispatchTouch(page, 'touchend', chip.x, chip.y);
      await expect.poll(async () => await sentOrderCommands(page)).toEqual([command]);
    });

    test('touchcancel before release sends no command', async ({ page }) => {
      await readyWithTradingLines(page);
      const chip = await chipOf(page);
      await dispatchTouch(page, 'touchstart', chip.x, chip.y);
      await dispatchTouch(page, 'touchcancel', chip.x, chip.y);
      await expectNoOrderCommand(page);
    });
  });
}

/** The chips the hint cases hover, named as the stage's geometry helper lists them. */
const CHIP_HINT_CASES = [
  { list: 'posCloses', name: 'position close', hint: 'Close position' },
  { list: 'posReverses', name: 'position reverse', hint: 'Reverse position' },
  { list: 'slClears', name: 'stop loss clear', hint: 'Remove stop loss' },
] as const;

/** How far inside the host frame a point clear of every trading row stays. */
const EMPTY_POINT_INSET_PX = 4;

/** How far above the highest painted trading row an empty chart point stays. */
const EMPTY_POINT_CLEARANCE_PX = 40;

/** How far a press drags off a chip to abandon its click. */
const CHIP_ABANDON_DRAG_PX = 40;

test.describe('trading chip hints', () => {
  type ChipList = (typeof CHIP_HINT_CASES)[number]['list'];
  const hostOf = (page: Page) => page.locator('.chart-host');
  const hintOf = async (page: Page) => await hostOf(page).getAttribute('title');

  async function chipOf(page: Page, list: ChipList) {
    return (await tradingLineGeometry(page))[list][0];
  }
  async function hoverChip(page: Page, list: ChipList) {
    const chip = await chipOf(page, list);
    await page.mouse.move(chip.x, chip.y);
    return chip;
  }
  /** A point in the pane above every painted trading row. */
  async function emptyPoint(page: Page) {
    const box = (await hostOf(page).boundingBox())!;
    const geometry = await tradingLineGeometry(page);
    const rows = [
      ...geometry.posCloses,
      ...geometry.posReverses,
      ...geometry.slClears,
      ...geometry.orderCancels,
      ...geometry.slLines,
    ];
    const topRow = Math.min(...rows.map((row) => row.y));
    return {
      x: box.x + box.width / 2,
      y: Math.max(box.y + EMPTY_POINT_INSET_PX, topRow - EMPTY_POINT_CLEARANCE_PX),
    };
  }
  /** A point outside the chart host, so moving there fires its pointerleave. */
  async function outsidePoint(page: Page) {
    const box = (await hostOf(page).boundingBox())!;
    if (box.x > 0) {
      return { x: box.x / 2, y: box.y + box.height / 2 };
    }
    if (box.y > 0) {
      return { x: box.x + box.width / 2, y: box.y / 2 };
    }
    return { x: box.x + box.width / 2, y: box.y + box.height + 1 };
  }

  test.beforeEach(async ({ page }) => {
    await readyWithTradingLines(page);
  });

  for (const { list, name, hint } of CHIP_HINT_CASES) {
    test(`hovering the ${name} chip shows its hint`, async ({ page }) => {
      await hoverChip(page, list);
      await expect.poll(async () => await hintOf(page)).toBe(hint);
    });
  }

  test('hovering a chip sends no order command', async ({ page }) => {
    for (const { list } of CHIP_HINT_CASES) {
      await hoverChip(page, list);
    }
    await expectNoOrderCommand(page);
  });

  test('moving to an empty part of the chart removes the hint', async ({ page }) => {
    await hoverChip(page, 'posCloses');
    await expect.poll(async () => await hintOf(page)).toBe('Close position');
    const point = await emptyPoint(page);
    await page.mouse.move(point.x, point.y);
    await expect.poll(async () => await hintOf(page)).toBeNull();
  });

  test('leaving the chart removes the hint', async ({ page }) => {
    await hoverChip(page, 'posCloses');
    await expect.poll(async () => await hintOf(page)).toBe('Close position');
    const point = await outsidePoint(page);
    await page.mouse.move(point.x, point.y);
    await expect.poll(async () => await hintOf(page)).toBeNull();
  });

  test('a press on the chip removes the hint', async ({ page }) => {
    const chip = await hoverChip(page, 'posCloses');
    await expect.poll(async () => await hintOf(page)).toBe('Close position');
    await page.mouse.down();
    await expect.poll(async () => await hintOf(page)).toBeNull();
    await page.mouse.move(chip.x - CHIP_ABANDON_DRAG_PX, chip.y - CHIP_ABANDON_DRAG_PX);
    await page.mouse.up();
    await expectNoOrderCommand(page);
  });
});

test.describe('staged stop-loss handle drag', () => {
  async function stageUnitsOrder(page: Page) {
    await gotoRiskBandStub(page);
    await openTradePanel(page);
    await page.locator('section.order-ticket .ticket-quote-side.buy').click();
    await page.locator('.ticket-menu-trigger').click();
    await page.getByRole('menuitemradio', { name: 'Units' }).click();
    await fillExitPrice(page, 'Stop loss', '1.0840');
  }
  async function handleCentre(page: Page) {
    return page.evaluate(() => {
      const api = (
        window as unknown as {
          __stagedWidgetTest: { geometry(): { slHandle: { x: number; y: number; w: number; h: number } | null } };
        }
      ).__stagedWidgetTest;
      const handle = api.geometry().slHandle;
      return handle ? { x: handle.x + handle.w / 2, y: handle.y + handle.h / 2 } : null;
    });
  }

  test('pointercancel stops the drag: later pointer moves no longer move the handle', async ({ page }) => {
    await stageUnitsOrder(page);
    // The handle floats beside the entry until the typed stop loss moves it onto its line, and the price
    // scale refits afterwards: wait until the picture stops moving before grabbing it.
    let previous: number | undefined;
    await expect
      .poll(async () => {
        const current = (await handleCentre(page))?.y;
        const settled = current !== undefined && current === previous;
        previous = current;
        await page.waitForTimeout(150);
        return settled;
      })
      .toBe(true);
    const start = (await handleCentre(page))!;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x, start.y + 30, { steps: 6 });
    await expect.poll(async () => (await handleCentre(page))!.y).toBeGreaterThan(start.y + 10);
    // Let the repaint of the last drag move settle so the cancelled position is a stable reference.
    await page.waitForTimeout(300);
    await dispatchOnHost(page, 'pointercancel');
    const afterCancel = (await handleCentre(page))!;
    await page.mouse.move(start.x, start.y + 80, { steps: 6 });
    await page.waitForTimeout(200);
    expect((await handleCentre(page))!.y).toBeCloseTo(afterCancel.y, 5);
    await page.mouse.up();
    expect(await sentOrderCommands(page)).toEqual([]);
  });
});
