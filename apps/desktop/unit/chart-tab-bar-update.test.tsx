// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ChartTabBar } from '../src/features/chart-tabs/ChartTabBar';

interface ChartTabBarFixtures {
  shownTabId: string | undefined;
  updateReason: string | undefined;
  tauriAvailable: boolean;
  platform: string;
}

const STRIP_MARKER = vi.hoisted(() => 'chart-tab-strip-marker');

const fixtures = vi.hoisted<ChartTabBarFixtures>(() => ({
  shownTabId: 'chart-tab-1',
  updateReason: undefined,
  tauriAvailable: true,
  platform: 'linux',
}));

const windowChrome = vi.hoisted(() => ({
  maximized: false,
  fullscreen: false,
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
}));

vi.mock('../src/features/open-charts/chartTabs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/open-charts/chartTabs')>();
  return {
    ...actual,
    useShownTabId: () => fixtures.shownTabId,
  };
});

vi.mock('../src/features/chart-tabs/ChartTabStrip', () => ({
  ChartTabStrip: () => <div>{STRIP_MARKER}</div>,
}));

vi.mock('../src/features/chart-tabs/useWindowChrome', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/chart-tabs/useWindowChrome')>();
  return {
    ...actual,
    useWindowChrome: () => windowChrome,
  };
});

vi.mock('../src/features/bridge/bridgeSelectors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/bridge/bridgeSelectors')>();
  return {
    ...actual,
    useTauriAvailable: () => fixtures.tauriAvailable,
  };
});

vi.mock('../src/features/settings/AppSettingsProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/settings/AppSettingsProvider')>();
  return {
    ...actual,
    useAppPlatform: () => fixtures.platform,
    useMt5UpdateReason: () => fixtures.updateReason,
  };
});

const UPDATE_REASON = 'MetaTrader 5 needs an update.';

beforeEach(() => {
  fixtures.shownTabId = 'chart-tab-1';
  fixtures.updateReason = undefined;
  fixtures.tauriAvailable = true;
  fixtures.platform = 'linux';
});

afterEach(cleanup);

/** Renders the bar and expects the drag spacer in place of the chart tab strip. */
function renderDragSpacerInsteadOfStrip(): void {
  render(<ChartTabBar />);

  expect(screen.queryByText(STRIP_MARKER)).toBeNull();
  expect(document.querySelector('.chart-tab-drag-spacer')).not.toBeNull();
}

test('a shown tab without the update lock renders the chart tab strip', () => {
  render(<ChartTabBar />);

  expect(screen.queryByText(STRIP_MARKER)).not.toBeNull();
  expect(document.querySelector('.chart-tab-drag-spacer')).toBeNull();
});

test('the update lock replaces the chart tab strip with the drag spacer', () => {
  fixtures.updateReason = UPDATE_REASON;

  renderDragSpacerInsteadOfStrip();
});

test('the update lock renders nothing without Tauri', () => {
  fixtures.updateReason = UPDATE_REASON;
  fixtures.tauriAvailable = false;
  const { container } = render(<ChartTabBar />);

  expect(container.firstChild).toBeNull();
});

test('no shown tab without the update lock renders the empty strip', () => {
  fixtures.shownTabId = undefined;

  renderDragSpacerInsteadOfStrip();
});
