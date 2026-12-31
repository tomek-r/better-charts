// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { StoredTicksSection } from '../src/features/settings/StoredTicksSection';
import {
  loadTickStoreLimit,
  saveTickStoreLimit,
  type TickStoreBroker,
} from '../src/features/settings/appSettingsCommands';
import { formatLimitGigabytes, parseLimitGigabytes } from '../src/features/settings/storedTicksLimit';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';

/** The brokers the section reads on mount and again after a limit is applied. */
const BROKERS: readonly TickStoreBroker[] = [
  { server: 'Broker-Demo', bytes: 1_572_864 },
  { server: 'Broker-Live', bytes: 0 },
];

const STORED_LIMIT_BYTES = 2_684_354_560;
const INVALID_LIMIT_TEXTS = ['1e3', '-1', '+1', '.', '1.', '0x1', '0', '0.0000000001', '99999999999999999999'];

// storedTicksLimit

test('parseLimitGigabytes turns whole gigabytes into bytes', () => {
  expect(parseLimitGigabytes('2')).toEqual({ kind: 'limit', maxBytes: 2_147_483_648 });
});

test('parseLimitGigabytes accepts a point or a comma as the decimal mark', () => {
  expect(parseLimitGigabytes('2.5')).toEqual({ kind: 'limit', maxBytes: STORED_LIMIT_BYTES });
  expect(parseLimitGigabytes('2,5')).toEqual({ kind: 'limit', maxBytes: STORED_LIMIT_BYTES });
});

test('parseLimitGigabytes reads empty or blank text as no limit', () => {
  expect(parseLimitGigabytes('')).toEqual({ kind: 'limit', maxBytes: null });
  expect(parseLimitGigabytes('  ')).toEqual({ kind: 'limit', maxBytes: null });
});

test('parseLimitGigabytes ignores surrounding whitespace', () => {
  expect(parseLimitGigabytes(' 2.5 ')).toEqual({ kind: 'limit', maxBytes: STORED_LIMIT_BYTES });
});

for (const invalidText of INVALID_LIMIT_TEXTS) {
  test(`parseLimitGigabytes rejects "${invalidText}"`, () => {
    expect(parseLimitGigabytes(invalidText)).toEqual({ kind: 'invalid' });
  });
}

test('formatLimitGigabytes shows no text for no limit', () => {
  expect(formatLimitGigabytes(null)).toBe('');
});

test('formatLimitGigabytes shows a byte count as plain gigabytes without trailing zeros', () => {
  expect(formatLimitGigabytes(STORED_LIMIT_BYTES)).toBe('2.5');
  expect(formatLimitGigabytes(1_073_741_824)).toBe('1');
});

test('formatLimitGigabytes shows the smallest shown gigabytes for a limit below it', () => {
  expect(formatLimitGigabytes(1)).toBe('0.000001');
});

// appSettingsCommands

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    get_tick_store_limit: () => STORED_LIMIT_BYTES,
    set_tick_store_limit: () => null,
    get_tick_store_brokers: () => BROKERS,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
});

test('loadTickStoreLimit reads the limit with get_tick_store_limit', async () => {
  expect(await loadTickStoreLimit()).toBe(STORED_LIMIT_BYTES);
  expect(host.calls).toEqual([{ command: 'get_tick_store_limit', payload: {} }]);
});

test('saveTickStoreLimit saves a limit with set_tick_store_limit and its maxBytes payload', async () => {
  await saveTickStoreLimit(2_147_483_648);
  expect(host.calls).toEqual([{ command: 'set_tick_store_limit', payload: { maxBytes: 2_147_483_648 } }]);
});

test('saveTickStoreLimit sends a null maxBytes for no limit', async () => {
  await saveTickStoreLimit(null);
  expect(host.calls).toEqual([{ command: 'set_tick_store_limit', payload: { maxBytes: null } }]);
});

// StoredTicksSection

/** The calls so far that named one command, oldest first. */
function callsOf(command: string): TauriCall[] {
  return host.calls.filter((call) => call.command === command);
}

function renderSection(): void {
  render(
    <ErrorNotificationsProvider>
      <StoredTicksSection />
      <ErrorNotifications />
    </ErrorNotificationsProvider>,
  );
}

function applyButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Apply' });
}

/** Waits for the field to finish reading its limit and answers the field's input. */
async function waitUntilReady(): Promise<HTMLInputElement> {
  const input = await screen.findByPlaceholderText('No limit');
  return input as HTMLInputElement;
}

/** Renders the section over no stored limit, waits until ready and types the size into the field. */
async function typeSizeOverNoLimit(size: string): Promise<HTMLInputElement> {
  host.replies.get_tick_store_limit = () => null;
  renderSection();
  const input = await waitUntilReady();
  fireEvent.change(input, { target: { value: size } });
  return input;
}

/** Waits until the app sent the save command and answers the save calls made so far. */
async function waitForSaveCalls(): Promise<TauriCall[]> {
  await waitFor(() => {
    expect(callsOf('set_tick_store_limit').length).toBeGreaterThan(0);
  });
  return callsOf('set_tick_store_limit');
}

test('a stored limit appears in the maximum size field', async () => {
  renderSection();

  const input = await waitUntilReady();
  expect(input.value).toBe('2.5');
});

test('no limit shows an empty field with the No limit placeholder and Apply disabled', async () => {
  host.replies.get_tick_store_limit = () => null;
  renderSection();

  const input = await waitUntilReady();
  expect(input.value).toBe('');
  expect(input.getAttribute('placeholder')).toBe('No limit');
  expect(applyButton().getAttribute('aria-disabled')).toBe('true');
});

test('typing 2 and clicking Apply sends the bytes once and reads the brokers again', async () => {
  await typeSizeOverNoLimit('2');

  fireEvent.click(applyButton());

  expect(await waitForSaveCalls()).toEqual([{ command: 'set_tick_store_limit', payload: { maxBytes: 2_147_483_648 } }]);
  await waitFor(() => {
    expect(callsOf('get_tick_store_brokers')).toHaveLength(2);
  });
});

test('Enter applies the typed size and prevents its default', async () => {
  const input = await typeSizeOverNoLimit('2');

  const notPrevented = fireEvent.keyDown(input, { key: 'Enter' });

  expect(notPrevented).toBe(false);
  expect(await waitForSaveCalls()).toEqual([{ command: 'set_tick_store_limit', payload: { maxBytes: 2_147_483_648 } }]);
});

test('clearing a stored limit sends no limit', async () => {
  renderSection();
  const input = await waitUntilReady();

  fireEvent.change(input, { target: { value: '' } });
  fireEvent.click(applyButton());

  expect(await waitForSaveCalls()).toEqual([{ command: 'set_tick_store_limit', payload: { maxBytes: null } }]);
});

test('invalid text shows the message, marks the field invalid and sends nothing', async () => {
  renderSection();
  const input = await waitUntilReady();

  fireEvent.change(input, { target: { value: '1.' } });

  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText('Enter a size above 0, or leave it empty for no limit.')).toBeTruthy();
  expect(applyButton().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(applyButton());
  expect(callsOf('set_tick_store_limit')).toEqual([]);
});

test('a failed save keeps the typed text and leaves Apply enabled', async () => {
  host.replies.set_tick_store_limit = () => {
    throw 'Stored ticks are unavailable';
  };
  const input = await typeSizeOverNoLimit('2');

  fireEvent.click(applyButton());

  await screen.findByText(/Stored ticks are unavailable/);
  expect(input.value).toBe('2');
  expect(applyButton().getAttribute('aria-disabled')).toBe('false');
});

test('a failed read leaves the maximum size field disabled', async () => {
  host.replies.get_tick_store_limit = () => {
    throw new Error('host refused the read');
  };
  renderSection();

  const input = await screen.findByPlaceholderText('Unavailable');

  await screen.findByText(/Could not read the size limit of the stored ticks\./);
  expect(input.hasAttribute('disabled')).toBe(true);
  expect(input.getAttribute('placeholder')).toBe('Unavailable');
  expect(applyButton().getAttribute('aria-disabled')).toBe('true');
});
