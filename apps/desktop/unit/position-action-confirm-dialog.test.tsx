// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  PositionActionConfirmDialog,
  type PendingPositionAction,
} from '../src/features/execution/PositionActionConfirmDialog';
import type { OpenPosition } from '../src/shared/bridge/types';

afterEach(cleanup);

/** What every close confirmation says instead of offering a one-click shortcut of its own. */
const ONE_CLICK_NOTE = 'Enable one-click trading in Trading settings to skip this confirmation.';

/** What a reversal tells the trader about the two legs its confirmation starts. */
const REVERSAL_NOTE =
  'The current position closes first and the opposite side opens at market once the close is confirmed.';

/** One open position of the portfolio; `side` and `volume` are the fields a case changes. */
function openPosition(overrides: Partial<OpenPosition>): OpenPosition {
  return {
    ticket: '1001',
    positionId: '1001',
    symbol: 'EURUSD',
    timeMs: 1_700_000_000_000,
    magic: '0',
    side: 'buy',
    volume: '1.50000000',
    priceOpen: '1.08500',
    priceCurrent: '1.08600',
    profit: '25.00',
    swap: '0.00',
    ...overrides,
  };
}

/** One confirmation the dialog can show, and every word of it. */
interface DialogCase {
  readonly name: string;
  readonly action: PendingPositionAction;
  readonly title: string;
  readonly confirmLabel: string;
  readonly paragraphs: readonly string[];
}

const DIALOG_CASES: readonly DialogCase[] = [
  {
    name: 'a reversal names the side that leaves and the one that takes its place',
    action: { kind: 'reverse', position: openPosition({ side: 'buy', volume: '1.00000000' }) },
    title: 'Reverse position?',
    confirmLabel: 'Reverse position',
    paragraphs: ['EURUSD BUY to SELL, 1 units', REVERSAL_NOTE],
  },
  {
    name: 'a reversal of a sell position offers the buy side in its place',
    action: { kind: 'reverse', position: openPosition({ side: 'sell', volume: '0.25000000' }) },
    title: 'Reverse position?',
    confirmLabel: 'Reverse position',
    paragraphs: ['EURUSD SELL to BUY, 0.25 units', REVERSAL_NOTE],
  },
  {
    name: 'a whole close asks about the position, at the volume the position holds',
    action: { kind: 'close', position: openPosition({ side: 'buy', volume: '1.50000000' }), volume: null },
    title: 'Close position?',
    confirmLabel: 'Close position',
    paragraphs: ['EURUSD BUY, 1.5 units', ONE_CLICK_NOTE],
  },
  {
    name: 'a partial close spells out the volume it closes, not the volume the position holds',
    action: { kind: 'close', position: openPosition({ side: 'buy', volume: '1.50000000' }), volume: '0.25' },
    title: 'Close part of position?',
    confirmLabel: 'Close 0.25 units',
    paragraphs: ['EURUSD BUY, 0.25 units', ONE_CLICK_NOTE],
  },
];

/** What one mounted confirmation leaves for a test to read. */
interface DialogRig {
  /** The element that asked for the dialog; a portalled panel leaves it empty. */
  readonly container: HTMLElement;
  /** The dialog panel itself, whose title, actions and body the trader reads. */
  readonly panel: HTMLElement;
}

/** Renders the confirmation of one action and hands back the panel it built. */
function renderDialog(action: PendingPositionAction): DialogRig {
  const { container } = render(
    <PositionActionConfirmDialog action={action} onConfirm={vi.fn<() => void>()} onCancel={vi.fn<() => void>()} />,
  );
  return { container, panel: screen.getByRole('dialog') };
}

/** The body copy of a dialog, in the order the trader reads it. */
function bodyCopy(panel: HTMLElement): (string | null)[] {
  return Array.from(panel.querySelectorAll('p'), (paragraph) => paragraph.textContent);
}

for (const dialogCase of DIALOG_CASES) {
  test(dialogCase.name, () => {
    const { panel } = renderDialog(dialogCase.action);
    const confirm = screen.getByRole('button', { name: dialogCase.confirmLabel });
    const cancel = screen.getByRole('button', { name: 'Cancel' });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(dialogCase.title);
    expect(confirm.className).toBe('modal-dialog-button primary');
    expect(cancel.className).toBe('modal-dialog-button secondary');
    expect(bodyCopy(panel)).toEqual(dialogCase.paragraphs);
  });
}

test('the confirmation leaves the subtree that asked for it and portals into the page body', () => {
  const { container, panel } = renderDialog({
    kind: 'close',
    position: openPosition({ side: 'sell', volume: '0.25000000' }),
    volume: null,
  });

  expect(container.childElementCount).toBe(0);
  expect(panel.parentElement?.parentElement).toBe(document.body);
});
