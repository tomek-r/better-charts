import { type Locator, type Page } from '@playwright/test';
import { savedDrawings } from './drawingToolbarPage';
import { panePoint, pickTool, savedSettings } from './drawingToolsPage';

/**
 * The drawing actions the note and table page cases share: picking a tool of the Text and notes
 * menu, pressing a pane spot or a spot clear of the drawing, the inline editor, the Undo button
 * and one value of a saved drawing's settings.
 */

/** The rail group the drawing tools sit in, and the menu that group opens. */
const NOTES_GROUP = 'text-notes';
const NOTES_MENU = 'Text and notes';

/** The editor the pane opens over a drawing, named as the app names it. */
const EDITOR_NAME = 'Drawing text';

/** The Undo button of the chart header. */
const UNDO_BUTTON_NAME = 'Undo';

/** A bar slot and the height a press elsewhere lands on, clear of the drawing a case placed. */
const ELSEWHERE_SLOT = 8;
const ELSEWHERE_DOWN = 0.8;

/** The inline editor one drawing's text is typed in. */
export function textEditor(page: Page): Locator {
  return page.getByRole('textbox', { name: EDITOR_NAME });
}

/** The Undo button of the chart header. */
export function undoButton(page: Page): Locator {
  return page.locator('.chart-header-tools').getByRole('button', { name: UNDO_BUTTON_NAME, exact: true });
}

/** Picks a tool of the Text and notes menu, the rail group the note and table tools sit in. */
export async function pickDrawingTool(page: Page, toolLabel: string): Promise<void> {
  await pickTool(page, toolLabel, NOTES_GROUP, NOTES_MENU);
}

/** Presses the pane spot at one bar slot and height share of the chart host. */
export async function pressSpot(page: Page, slot: number, down: number): Promise<void> {
  const point = await panePoint(page, slot, down);
  await page.mouse.click(point.x, point.y);
}

/** Presses a pane spot clear of the drawing a case placed, which settles the text its editor holds. */
export async function pressElsewhere(page: Page): Promise<void> {
  await pressSpot(page, ELSEWHERE_SLOT, ELSEWHERE_DOWN);
}

/** The value a saved drawing stores under one setting key, undefined while the backend holds no drawing. */
export async function savedDrawingSetting(page: Page, key: string): Promise<unknown> {
  const [record] = await savedDrawings(page);
  return record === undefined ? undefined : savedSettings(record)[key];
}
