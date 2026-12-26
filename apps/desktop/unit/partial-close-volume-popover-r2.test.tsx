// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { PartialCloseVolumePopover } from '../src/features/partial-close/PartialCloseVolumePopover';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

/** A 1.00 lot position: its quarter, half and three quarters are whole 0.1 lots, so every edit stays valid. */
const WHOLE_LOT: PartialCloseLimits = { volume: '1.00', min: '0.10000000', step: '0.10000000' };

const TITLE = 'Close part of EURUSD BUY';
const RETITLED = 'Close part of GBPUSD SELL';

/** The simulated page has no layout: scrolling the form into view is the one DOM call these cases fake. */
const scrollIntoView = vi.fn<(options?: boolean | ScrollIntoViewOptions) => void>();
Element.prototype.scrollIntoView = scrollIntoView;

afterEach(() => {
  cleanup();
  scrollIntoView.mockClear();
});

/** Mounts the popover on the whole lot; the caller confirms and dismisses nothing during the case. */
function mountPopover(title = TITLE) {
  const onConfirm = vi.fn<(volume: string | null) => void>();
  const onDismiss = vi.fn<() => void>();
  return render(
    <PartialCloseVolumePopover title={title} limits={WHOLE_LOT} onConfirm={onConfirm} onDismiss={onDismiss} />,
  );
}

test('opening the popover scrolls its form into view once, at the nearest edge', () => {
  mountPopover();

  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(scrollIntoView.mock.calls).toStrictEqual([[{ block: 'nearest' }]]);
});

test('editing the volume keeps the form where it opened, without bringing it into view again', () => {
  mountPopover();
  const field = screen.getByLabelText('Volume to close') as HTMLInputElement;

  fireEvent.change(field, { target: { value: '0.2' } });
  expect(field.value).toBe('0.2');
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(field.value).toBe('1');
  fireEvent.change(field, { target: { value: '0.05' } });
  expect(field.value).toBe('0.05');

  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});

test('re-rendering the popover for another title leaves the form where it is', () => {
  const view = mountPopover();
  const onConfirm = vi.fn<(volume: string | null) => void>();
  const onDismiss = vi.fn<() => void>();

  view.rerender(
    <PartialCloseVolumePopover title={RETITLED} limits={WHOLE_LOT} onConfirm={onConfirm} onDismiss={onDismiss} />,
  );

  expect(screen.getByText(RETITLED).tagName).toBe('STRONG');
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});

test('closing the popover scrolls nothing further, and reopening scrolls the new form once', () => {
  const view = mountPopover();

  view.unmount();
  expect(scrollIntoView).toHaveBeenCalledTimes(1);

  mountPopover();
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  expect(scrollIntoView.mock.calls[1]).toStrictEqual([{ block: 'nearest' }]);
});
