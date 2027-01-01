// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import type { OpenChartsFields } from '../src/features/open-charts/openChartsStore';
import { AppSettingsProvider, useAppSettingsActions } from '../src/features/settings/AppSettingsProvider';
import { BridgeScreen } from '../src/features/settings/setup/BridgeScreen';
import {
  forgetMt5VersionsVerified,
  rememberMt5VersionsVerified,
} from '../src/features/settings/setup/verifiedMt5Versions';
import type { BridgeStatus } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { LATEST_CANDLE } from './helpers/latestCandle';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

const HISTORY_WAIT_MARKER = vi.hoisted(() => 'history-wait-notice-marker');
const mockAnswers = vi.hoisted(() => ({ cannotBeDrawn: false, everyChartLoading: false }));

vi.mock('../src/features/bridge/useChartCannotBeDrawn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/features/bridge/useChartCannotBeDrawn')>();
  return {
    ...actual,
    useChartCannotBeDrawn: () => mockAnswers.cannotBeDrawn,
    useChartLoadingMarketData: () => mockAnswers.everyChartLoading,
    useEveryChartLoadingMarketData: () => mockAnswers.everyChartLoading,
    useChartLoadWait: () => ({ loading: mockAnswers.everyChartLoading, saidByPane: false }),
  };
});

vi.mock('../src/features/chart/historyWait/HistoryWaitNotice', () => ({
  HistoryWaitNotice: () => <span>{HISTORY_WAIT_MARKER}</span>,
}));

const UPDATE_TITLE = 'MetaTrader 5 needs an update';
const UPDATE_HINT = 'Install the new files to continue.';
const LOADING_TITLE = 'Loading market data';
const SETUP_REGION = 'MetaTrader 5 setup';
const OUTDATED_COMPONENT_MESSAGE = 'App requires MT5 bridge version 1.012, but installed bridge version is 1.006.';
const CONNECTED: BridgeStatus = { state: 'connected' };
const CONNECTING: BridgeStatus = { state: 'connecting' };

const LOCKED_DEVICES = [
  { name: 'a completed device', completed: true },
  { name: 'a device that never finished its setup', completed: false },
] as const;

const UNMARKED_LOADING_CASES = [
  {
    name: 'a completed device awaiting the bridge says Loading market data without the history-wait marker',
    unverifiedDevice: false,
    bridgeCase: { completed: true, status: CONNECTING, cannotBeDrawn: true },
  },
  {
    name: 'an unverified completed device with a drawn chart says Loading market data without the marker',
    unverifiedDevice: true,
    bridgeCase: { completed: true, status: CONNECTING, hasCandle: true },
  },
] as const;

interface BridgeCase {
  readonly completed: boolean;
  readonly lockReason?: string;
  readonly status: BridgeStatus;
  readonly tauriAvailable?: boolean;
  readonly cannotBeDrawn?: boolean;
  readonly everyChartLoading?: boolean;
  readonly hasCandle?: boolean;
}

let host: TauriHost;

beforeEach(() => {
  mockAnswers.cannotBeDrawn = false;
  mockAnswers.everyChartLoading = false;
  // The device of every case here has passed the bridge's MT5 version check, so its chart is uncovered at once.
  rememberMt5VersionsVerified();
  host = createTauriHost({
    get_app_settings: () => Promise.resolve({}),
    list_mt5_installations: () => [],
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  localStorage.clear();
});

/** An empty open-charts store standing in for the window's charts, since the chart answers are mocked. */
function emptyOpenCharts() {
  return createFieldStore<OpenChartsFields>({
    charts: [],
    activeKey: 'chart-1',
    group: undefined,
    groups: [],
  });
}

/** Prepares the settings store the way the app starts a case, before BridgeScreen's first render. */
function PreparedBridge({ completed, lockReason }: { completed: boolean; lockReason?: string }): ReactNode {
  const actions = useAppSettingsActions();
  const prepared = useRef(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (prepared.current) {
      return;
    }
    prepared.current = true;
    if (completed) {
      actions.dismissSetupComplete();
    }
    if (lockReason !== undefined) {
      actions.requireMt5Update(lockReason);
    }
    setShown(true);
  }, [actions, completed, lockReason]);
  return shown ? <BridgeScreen /> : null;
}

function renderBridge(bridgeCase: BridgeCase): void {
  mockAnswers.cannotBeDrawn = bridgeCase.cannotBeDrawn ?? false;
  mockAnswers.everyChartLoading = bridgeCase.everyChartLoading ?? false;
  const session = createIsolatedBridgeSession();
  session.stores.connection.setField('tauriAvailable', bridgeCase.tauriAvailable ?? true);
  session.stores.connection.setField('status', bridgeCase.status);
  if (bridgeCase.hasCandle === true) {
    session.stores.market.setField('latestCandle', LATEST_CANDLE);
  }
  render(
    <ErrorNotificationsProvider>
      <OpenChartsScope store={emptyOpenCharts()}>
        <BridgeSessionScope session={session}>
          <AppSettingsProvider tauriAvailable={false}>
            <PreparedBridge completed={bridgeCase.completed} lockReason={bridgeCase.lockReason} />
          </AppSettingsProvider>
        </BridgeSessionScope>
      </OpenChartsScope>
    </ErrorNotificationsProvider>,
  );
}

function expectUpdateLockShown(): void {
  const region = screen.getByRole('region', { name: UPDATE_TITLE });
  expect(within(region).getByText(UPDATE_HINT)).not.toBeNull();
  expect(screen.queryByText(HISTORY_WAIT_MARKER)).toBeNull();
  expect(screen.queryByRole('region', { name: SETUP_REGION })).toBeNull();
}

for (const device of LOCKED_DEVICES) {
  test(`the MT5 update lock shows on ${device.name} even while the chart loads`, () => {
    renderBridge({
      completed: device.completed,
      lockReason: OUTDATED_COMPONENT_MESSAGE,
      status: CONNECTED,
      cannotBeDrawn: true,
      everyChartLoading: true,
      hasCandle: true,
    });

    expectUpdateLockShown();
  });
}

test('a completed device loading its charts says Loading market data with the history-wait marker', () => {
  renderBridge({ completed: true, status: CONNECTED, everyChartLoading: true, hasCandle: true });

  expect(screen.getByRole('region', { name: LOADING_TITLE })).not.toBeNull();
  expect(screen.queryByText(HISTORY_WAIT_MARKER)).not.toBeNull();
});

for (const loadingCase of UNMARKED_LOADING_CASES) {
  test(loadingCase.name, () => {
    if (loadingCase.unverifiedDevice) {
      forgetMt5VersionsVerified();
    }
    renderBridge(loadingCase.bridgeCase);

    expect(screen.getByRole('region', { name: LOADING_TITLE })).not.toBeNull();
    expect(screen.queryByText(HISTORY_WAIT_MARKER)).toBeNull();
  });
}

test('an unverified completed device whose MT5 files are outdated shows the update lock', () => {
  forgetMt5VersionsVerified();
  renderBridge({
    completed: true,
    lockReason: OUTDATED_COMPONENT_MESSAGE,
    status: CONNECTING,
    hasCandle: true,
  });

  expectUpdateLockShown();
});

test('a completed device with neither wait shows nothing', () => {
  renderBridge({ completed: true, status: CONNECTED, hasCandle: true });

  expect(screen.queryByRole('region', { name: LOADING_TITLE })).toBeNull();
  expect(screen.queryByRole('region', { name: UPDATE_TITLE })).toBeNull();
  expect(screen.queryByText(HISTORY_WAIT_MARKER)).toBeNull();
});
