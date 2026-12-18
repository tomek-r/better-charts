import { expect, type Locator, type Page } from '@playwright/test';
import { chartDrawings, savedDrawings } from './drawingToolbarPage';
import { openObjectTree, paneGroup } from './indicatorObjectTree';
import { openChart } from './openChart';
import { savedProfile } from './savedProfile';
import { EURUSD_CHART } from './savedIndicators';
import { gotoWithStub } from './tauriStub';

/**
 * The pane-drawing steps the pane object tree and undo/redo specs share: the records they boot the
 * chart with, the rows a pane paints for them, and the drawings the stub's backend holds.
 */

/** The pane the seeded RSI indicator opens. */
export const RSI_PANE_GROUP = 'Pane 2';

/** The indicator the chart boots with, so the pane its drawings sit on exists. */
export const SAVED_RSI = { instanceId: 'rsi-1', definitionId: 'rsi', settings: {} };

export const RSI_DRAWING_ID = 'rsi-pane-line';
export const PRICE_DRAWING_ID = 'price-pane-line';
export const ORPHAN_DRAWING_ID = 'orphan-pane-line';

export const DRAWINGS_LIST_NAME = 'Drawings and indicators';
export const INDICATORS_LIST_NAME = 'Indicators';

const ROW_SELECTOR = 'li.object-tree-row';
const DRAWING_ROW_NAME = 'Horizontal line';

/** The buttons a drawing's row paints on hover: one takes it off the chart, one hides it, one locks it. */
export const REMOVE_DRAWING_BUTTON_NAME = /^(Remove|Delete)/;
export const HIDE_DRAWING_BUTTON_NAME = /^(Hide|Show)/;
export const LOCK_DRAWING_BUTTON_NAME = /^(Lock|Unlock)/;

export interface HorizontalLineSeed {
  readonly id: string;
  readonly zOrder: number;
  readonly price: string;
  /** Left out for a price-pane line. */
  readonly paneId?: string;
}

/** The bar the seeded records sit on: the first anchor of the range profile the drawing specs seed. */
function anchorTimeMs(): number {
  const anchor = savedProfile('anchor', { locked: false, visible: true }).points.at(0);
  if (anchor === undefined) {
    throw new Error('The seeded profile carries no anchor point');
  }
  return anchor.timeMs;
}

const ANCHOR_TIME_MS = anchorTimeMs();

/** One horizontal line in the shape the stub's backend holds it; a price-pane line carries no paneId. */
export function savedHorizontalLine({ id, zOrder, price, paneId }: HorizontalLineSeed) {
  const placement: { paneId?: string } = {};
  if (paneId !== undefined) {
    placement.paneId = paneId;
  }
  return {
    ...placement,
    id,
    toolId: 'horizontalLine',
    locked: false,
    visible: true,
    belowBars: false,
    zOrder,
    settings: {},
    points: [{ timeMs: ANCHOR_TIME_MS, price }],
  };
}

/** The three lines the specs seed: one on the RSI pane, one on the price pane, one whose pane is gone. */
export const RSI_PANE_LINE = savedHorizontalLine({
  id: RSI_DRAWING_ID,
  zOrder: 1024,
  price: '50',
  paneId: SAVED_RSI.instanceId,
});

export const PRICE_PANE_LINE = savedHorizontalLine({ id: PRICE_DRAWING_ID, zOrder: 2048, price: '1.08' });

export const ORPHAN_PANE_LINE = savedHorizontalLine({
  id: ORPHAN_DRAWING_ID,
  zOrder: 3072,
  price: '1.08',
  paneId: 'gone-1',
});

/** Boots the chart on the stub with the seeded RSI and drawings, then opens the object tree. */
export async function bootWithDrawings(
  page: Page,
  records: readonly Record<string, unknown>[],
  platform?: 'windows' | 'macos' | 'linux',
): Promise<void> {
  await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { indicators: [SAVED_RSI] } },
    chartDrawings: { [EURUSD_CHART]: [...records] },
    platform,
  });
  await openChart(page);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(records.length);
  await openObjectTree(page);
}

export function paneRows(page: Page, group: string): Locator {
  return paneGroup(page, group).locator(ROW_SELECTOR);
}

export function drawingRowSelector(drawingId: string): string {
  return `${ROW_SELECTOR}[data-drawing-id="${drawingId}"]`;
}

/** The row a pane group paints for a drawing. */
export function drawingRow(page: Page, group: string, drawingId: string): Locator {
  return paneGroup(page, group).locator(drawingRowSelector(drawingId));
}

/** The row painted for a drawing anywhere in the tree, in whichever pane lists it. */
export function drawingRowAnywhere(page: Page, drawingId: string): Locator {
  return page.locator(drawingRowSelector(drawingId));
}

export function indicatorRow(page: Page, group: string, instanceId: string): Locator {
  return paneGroup(page, group).locator(`${ROW_SELECTOR}[data-instance-id="${instanceId}"]`);
}

/** The list a pane group paints its rows in, named for what it holds. */
export function groupList(page: Page, group: string, name: string): Locator {
  return paneGroup(page, group).getByRole('list', { name });
}

export function drawingNameButton(page: Page, group: string, drawingId: string): Locator {
  return drawingRow(page, group, drawingId).getByRole('button', { name: DRAWING_ROW_NAME, exact: true });
}

/** A row paints its buttons only while the pointer is over it. */
export async function clickRowButton(row: Locator, name: string | RegExp): Promise<void> {
  await row.hover();
  await row.getByRole('button', { name }).click();
}

export async function savedZOrder(page: Page, drawingId: string): Promise<number> {
  const records = await savedDrawings(page);
  const record = records.find((candidate) => candidate.id === drawingId);
  if (record === undefined) {
    throw new Error(`The backend holds no drawing ${drawingId}`);
  }
  return Number(record.zOrder);
}

/** The ids the stub's backend holds, in save order. */
export async function savedDrawingIds(page: Page): Promise<string[]> {
  const records = await savedDrawings(page);
  return records.map((record) => String(record.id));
}
