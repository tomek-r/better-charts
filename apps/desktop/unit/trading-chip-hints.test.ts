// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { chipHintFor, showChipHint } from '../src/features/chart/engine/trading/tradingChipHints';
import type { TradingChipKind } from '../src/features/chart/engine/trading/tradingOverlayGestures';

const CHIP_HINT_CASES: ReadonlyArray<readonly [kind: TradingChipKind, hint: string]> = [
  ['posClose', 'Close position'],
  ['posPartial', 'Close part of position'],
  ['posReverse', 'Reverse position'],
  ['orderCancel', 'Cancel order'],
  ['slClear', 'Remove stop loss'],
  ['tpClear', 'Remove take profit'],
];

function createHost(title?: string): HTMLDivElement {
  const host = document.createElement('div');
  if (title !== undefined) {
    host.setAttribute('title', title);
  }
  document.body.replaceChildren(host);
  return host;
}

test.each(CHIP_HINT_CASES)('chipHintFor names the %s chip action as "%s"', (kind, hint) => {
  expect(chipHintFor({ kind, id: 'chip-1' })).toBe(hint);
});

test('chipHintFor answers null when nothing is grabbed', () => {
  expect(chipHintFor(null)).toBeNull();
});

test('chipHintFor answers null for a draggable line', () => {
  expect(chipHintFor({ kind: 'line', line: 'order', id: 'order-1' })).toBeNull();
  expect(chipHintFor({ kind: 'line', line: 'sl', id: 'position-1' })).toBeNull();
  expect(chipHintFor({ kind: 'line', line: 'tp', id: 'position-1' })).toBeNull();
});

test('showChipHint writes the hint into the host title', () => {
  const host = createHost();

  showChipHint(host, 'Cancel order');

  expect(host.getAttribute('title')).toBe('Cancel order');
});

test('showChipHint replaces the hint already shown', () => {
  const host = createHost('Close position');

  showChipHint(host, 'Reverse position');

  expect(host.getAttribute('title')).toBe('Reverse position');
});

test('showChipHint removes the title attribute for a null hint', () => {
  const host = createHost('Remove stop loss');

  showChipHint(host, null);

  expect(host.hasAttribute('title')).toBe(false);
});

test('showing the hint already shown touches the DOM no more', () => {
  const host = createHost('Close part of position');
  const setTitle = vi.spyOn(host, 'setAttribute');
  const removeTitle = vi.spyOn(host, 'removeAttribute');

  showChipHint(host, 'Close part of position');

  expect(setTitle).not.toHaveBeenCalled();
  expect(removeTitle).not.toHaveBeenCalled();
});

test('removing a title the host does not have touches the DOM no more', () => {
  const host = createHost();
  const setTitle = vi.spyOn(host, 'setAttribute');
  const removeTitle = vi.spyOn(host, 'removeAttribute');

  showChipHint(host, null);

  expect(setTitle).not.toHaveBeenCalled();
  expect(removeTitle).not.toHaveBeenCalled();
});
