// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketExits } from '../src/features/order-ticket/exits/OrderTicketExits';
import type { AccountSnapshot, RiskPreview } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  arrangeExitsScene,
  PREVIEW,
  QUOTE,
  RICHER_PREVIEW,
  type ExitsScene,
  type ExitsStores,
} from './helpers/exitsScene';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf } from './helpers/tradingData';

/** The hint the panel shows while the chart's instrument has no usable tick size. */
const TICK_HINT = 'Tick size unknown — ticks⇄price conversion disabled.';

/** The same preview of an older draft, which only the last-preview fallback can still offer. */
const OLDER_PREVIEW: RiskPreview = { ...PREVIEW, draftVersion: 2 };

/** One exit row of the panel; the panel renders the take profit row first and the stop loss row second. */
type ExitRowLabel = 'Take profit' | 'Stop loss';

/** The mounted ticket its stores belong to: a case arranges those stores, then reads the rendered panel. */
interface ExitsRig extends ExitsStores {
  readonly container: HTMLElement;
}

/** The host each case runs against; the exits panel asks nothing of it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the exits panel in the ticket the app mounts it in, and hands back the stores the panel reads. */
function renderExits(): ExitsRig {
  const tree = createTicketTree();
  const { container } = render(<OrderTicketExits />, { wrapper: tree.Providers });
  return { container, order: tree.stores, bridge: tree.session.stores };
}

/** One element the panel rendered; a missing one fails the case by its selector instead of a null read. */
function elementOf<T extends Element>(root: HTMLElement, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`the panel renders no ${selector}`);
  }
  return found;
}

/** The section head button: its expanded attribute and its download caret. */
function headOf(container: HTMLElement): HTMLButtonElement {
  return elementOf<HTMLButtonElement>(container, '.ticket-collapse-head');
}

/** One exit row: the take profit row first, the stop loss row second. */
function rowOf(container: HTMLElement, label: ExitRowLabel): HTMLElement {
  const wanted = label === 'Take profit' ? 0 : 1;
  const rows = [...container.querySelectorAll<HTMLElement>('.ticket-exit')];
  const found = rows.find((_, index) => index === wanted);
  if (found === undefined) {
    throw new Error(`the panel renders no ${label} row`);
  }
  return found;
}

/** The unit word one exit row's label ends with: the field the row edits. */
function rowLabelOf(container: HTMLElement, label: ExitRowLabel): string {
  const span = elementOf<HTMLElement>(rowOf(container, label), '.ticket-row-label');
  return (span.textContent ?? '').trim();
}

/** The value field of one exit row: the ticks field in ticks mode, the price field otherwise. */
function valueInputOf(container: HTMLElement, label: ExitRowLabel): HTMLInputElement {
  return elementOf<HTMLInputElement>(rowOf(container, label), 'input.ticket-value');
}

/** The readout beside one exit row's value field: the converted price or the converted ticks. */
function readoutOf(container: HTMLElement, label: ExitRowLabel): string {
  return elementOf<HTMLElement>(rowOf(container, label), '.ticket-unit-readout').textContent ?? '';
}

/** The risk reward hint the panel shows, or null while it shows none. */
function riskRewardText(): string | null {
  return screen.queryByText(/^RR /)?.textContent ?? null;
}

test('the section starts open on both exit rows with the download caret and asks the host nothing', () => {
  const rig = renderExits();

  const head = headOf(rig.container);
  expect(head.getAttribute('aria-expanded')).toBe('true');
  expect(head.textContent).toBe('Exits ▾');
  expect(rowLabelOf(rig.container, 'Take profit')).toBe('Take profit, price');
  expect(rowLabelOf(rig.container, 'Stop loss')).toBe('Stop loss, price');
  expect(riskRewardText()).toBeNull();
  expect(host.calls).toEqual([]);
});

test('clicking the section head collapses the panel and clicking it again opens the rows back', () => {
  const rig = renderExits();

  fireEvent.click(headOf(rig.container));
  expect(headOf(rig.container).getAttribute('aria-expanded')).toBe('false');
  expect(headOf(rig.container).textContent).toBe('Exits ▸');
  expect(rig.order.editor.getState().exitsOpen).toBe(false);
  expect(rig.container.querySelectorAll('.ticket-exit').length).toBe(0);

  fireEvent.click(headOf(rig.container));
  expect(headOf(rig.container).getAttribute('aria-expanded')).toBe('true');
  expect(headOf(rig.container).textContent).toBe('Exits ▾');
  expect(rig.order.editor.getState().exitsOpen).toBe(true);
  expect(rig.container.querySelectorAll('.ticket-exit').length).toBe(2);
});

test('a section the ticket stores hold closed shows the collapsed caret and keeps the rows unmounted', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, {});

  act(() => {
    rig.order.editor.setState({ exitsOpen: false });
  });

  expect(headOf(rig.container).getAttribute('aria-expanded')).toBe('false');
  expect(headOf(rig.container).textContent).toBe('Exits ▸');
  expect(rig.container.querySelector('.ticket-collapse-body')).toBeNull();

  act(() => {
    rig.order.draft.setState({ slOn: false, tpOn: false });
    rig.order.broker.setState({ riskPreview: undefined });
  });
  expect(rig.container.querySelectorAll('.ticket-exit').length).toBe(0);
  expect(riskRewardText()).toBeNull();
  expect(headOf(rig.container).textContent).toBe('Exits ▸');
});

test('a broker preview of this draft sets the label and leaves both levels valid', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, {});

  expect(riskRewardText()).toBe('RR 2.50');
  expect(screen.queryByText(TICK_HINT)).toBeNull();
  expect(valueInputOf(rig.container, 'Take profit').value).toBe('101');
  expect(valueInputOf(rig.container, 'Stop loss').value).toBe('99');
  expect(valueInputOf(rig.container, 'Take profit').className).toBe('ticket-value');
  expect(valueInputOf(rig.container, 'Stop loss').className).toBe('ticket-value');
});

test('a volume typed with surrounding spaces still matches the broker preview', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, { draft: { orderVolume: ' 0.5 ' } });

  expect(riskRewardText()).toBe('RR 2.50');
});

test('an instrument without a tick size shows the tick hint and still matches the preview', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, { instrument: null });

  expect(screen.queryByText(TICK_HINT)).not.toBeNull();
  expect(riskRewardText()).toBe('RR 2.50');
});

test('a broker sizing error keeps the price ratio in the label instead of the broker amounts', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, { broker: { riskError: 'Risk preview failed.' } });

  expect(riskRewardText()).toBe('RR 1.00');
});

/** The account each currency case publishes; only a currency naming the preview's keeps the broker amounts. */
const CURRENCY_CASES: readonly { name: string; account: AccountSnapshot | null; expected: string }[] = [
  { name: 'the account publishes USD for a USD preview', account: accountOf(), expected: 'RR 2.50' },
  { name: 'no account is published yet', account: null, expected: 'RR 1.00' },
];

for (const currencyCase of CURRENCY_CASES) {
  test(`the label reads ${currencyCase.expected} while ${currencyCase.name}`, () => {
    const rig = renderExits();
    arrangeExitsScene(rig, { account: currencyCase.account });

    expect(riskRewardText()).toBe(currencyCase.expected);
  });
}

/** One exit switched off: the display needs both levels on before it has a label to show. */
const OFF_EXIT_CASES: readonly { name: string; draft: Partial<OrderTicketDraftStore> }[] = [
  { name: 'the stop loss is off', draft: { slOn: false } },
  { name: 'the take profit is off', draft: { tpOn: false } },
];

for (const offCase of OFF_EXIT_CASES) {
  test(`no risk reward label is shown while ${offCase.name}`, () => {
    const rig = renderExits();
    arrangeExitsScene(rig, { draft: offCase.draft });

    expect(riskRewardText()).toBeNull();
  });
}

/** The two previews a stale projection leaves to choose from, and the label each choice earns. */
const LAST_PREVIEW_CASES: readonly { name: string; draftVersion: number; expected: string }[] = [
  { name: 'the projection of the draft on screen', draftVersion: 3, expected: 'RR 2.50' },
  { name: 'the ref the coordination still holds', draftVersion: 4, expected: 'RR 4.00' },
];

for (const lastPreviewCase of LAST_PREVIEW_CASES) {
  test(`the label reads ${lastPreviewCase.expected} from ${lastPreviewCase.name}`, () => {
    const rig = renderExits();
    arrangeExitsScene(rig, {
      draft: { draftVersion: lastPreviewCase.draftVersion },
      broker: { riskPreview: OLDER_PREVIEW, riskProjection: PREVIEW },
      previewRef: RICHER_PREVIEW,
    });

    expect(riskRewardText()).toBe(lastPreviewCase.expected);
  });
}

/** One stop-distance case: which of the two price fields the guard marks invalid. */
const STOP_CASES: readonly {
  name: string;
  scene: ExitsScene;
  stopLossClass: string;
  takeProfitClass: string;
}[] = [
  {
    name: 'a market order measures its levels from the streamed quote',
    scene: { quote: QUOTE, draft: { stopLoss: '99.9', takeProfit: '100.5' } },
    stopLossClass: 'ticket-value',
    takeProfitClass: 'ticket-value invalid',
  },
  {
    name: 'a limit order measures its levels from the entry price',
    scene: { quote: QUOTE, draft: { orderKind: 'limit', stopLoss: '99.9', takeProfit: '100.5' } },
    stopLossClass: 'ticket-value invalid',
    takeProfitClass: 'ticket-value',
  },
  {
    name: 'a draft that is not staged on the chart marks no level invalid',
    scene: { quote: QUOTE, draft: { stagedOnChart: false, stopLoss: '99.9', takeProfit: '100.5' } },
    stopLossClass: 'ticket-value',
    takeProfitClass: 'ticket-value',
  },
];

for (const stopCase of STOP_CASES) {
  test(`the stop-distance guard marks the price fields to refuse when ${stopCase.name}`, () => {
    const rig = renderExits();
    arrangeExitsScene(rig, stopCase.scene);

    expect(valueInputOf(rig.container, 'Stop loss').className).toBe(stopCase.stopLossClass);
    expect(valueInputOf(rig.container, 'Take profit').className).toBe(stopCase.takeProfitClass);
  });
}

test('tick units with a known tick size edit ticks and read the converted price back', () => {
  const rig = renderExits();
  arrangeExitsScene(rig, { draft: { slUnit: 'ticks', tpUnit: 'ticks' } });

  const takeProfit = valueInputOf(rig.container, 'Take profit');
  expect(takeProfit.type).toBe('number');
  expect(takeProfit.value).toBe('100');
  expect(valueInputOf(rig.container, 'Stop loss').value).toBe('100');
  expect(rowLabelOf(rig.container, 'Take profit')).toBe('Take profit, ticks');
  expect(rowLabelOf(rig.container, 'Stop loss')).toBe('Stop loss, ticks');
  expect(readoutOf(rig.container, 'Take profit')).toBe('101 price');
  expect(readoutOf(rig.container, 'Stop loss')).toBe('99 price');
  const swap = elementOf<HTMLButtonElement>(rowOf(rig.container, 'Take profit'), '.ticket-swap');
  expect(swap.getAttribute('aria-label')).toBe('Swap Take profit input to price');
});
