// @vitest-environment jsdom
import { openUrl } from '@tauri-apps/plugin-opener';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AboutSettingsPanel } from '../src/features/settings/about/AboutSettingsPanel';

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

/** The page the licence link names: the Lightweight Charts licence on GitHub. */
const LICENCE_URL = 'https://github.com/tradingview/lightweight-charts/blob/master/LICENSE';

/** The vendor site the copyright sentence ends with. */
const SITE_URL = 'https://www.tradingview.com/';

/** The two links the panel renders: how the test names each one, its label and its address. */
const LINK_CASES: readonly { name: string; label: string; href: string }[] = [
  { name: 'the licence link', label: 'Apache License 2.0', href: LICENCE_URL },
  { name: 'the site link', label: 'tradingview.com', href: SITE_URL },
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The text of every hint sentence the panel renders, in the order it renders them. */
function hintSentences(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll('p'), (hint) => hint.textContent);
}

test('the panel heads its notice as third-party software', () => {
  render(<AboutSettingsPanel />);

  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Third-party software');
});

test('both hint sentences keep their space before the link each one ends with', () => {
  const { container } = render(<AboutSettingsPanel />);

  expect(hintSentences(container)).toStrictEqual([
    'Charts are drawn with TradingView Lightweight Charts™, licensed under the Apache License 2.0.',
    'TradingView Lightweight Charts™ Copyright © 2025 TradingView, Inc. tradingview.com',
  ]);
});

for (const linkCase of LINK_CASES) {
  test(`${linkCase.name} carries the address of the page it names`, () => {
    render(<AboutSettingsPanel />);

    expect(screen.getByRole('link', { name: linkCase.label }).getAttribute('href')).toBe(linkCase.href);
  });

  test(`clicking ${linkCase.name} cancels the navigation and hands its address to the opener`, () => {
    render(<AboutSettingsPanel />);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });

    screen.getByRole('link', { name: linkCase.label }).dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith(linkCase.href);
  });
}
