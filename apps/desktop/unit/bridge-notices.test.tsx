// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import {
  AppSettingsProvider,
  useAppSettingsActions,
  useSetupGuideOpen,
} from '../src/features/settings/AppSettingsProvider';
import { BridgeNotices } from '../src/features/settings/setup/BridgeNotices';
import { BridgeSetupScreen } from '../src/features/settings/setup/BridgeSetupScreen';
import { preloadSetupGuide } from '../src/features/settings/setup/setup-guide-modal/LazySetupGuideModal';
import type { AppSettingsHandlers } from '../src/features/settings/useAppSettings';
import type { BridgeStatus } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { candleOf } from './helpers/tradingData';

vi.mock('../src/features/settings/setup/setup-guide-modal/LazySetupGuideModal', () => ({
  preloadSetupGuide: vi.fn(),
}));

const TOKEN_MISMATCH_MESSAGE = 'MetaTrader 5 uses a different bridge token.';
const NOT_SENDING_DATA_MESSAGE =
  'MetaTrader 5 is not sending data. Check that MetaTrader 5 and the BetterChartsBridge EA are running.';
const NOT_CONNECTED_MESSAGE = 'MetaTrader 5 is not connected.';
const OTHER_REFUSAL_MESSAGE = 'Handshake failed with the terminal.';
const CONNECT_TITLE = 'Connect MetaTrader 5';
const CONNECT_HINT = 'Install the Better Charts EA in MetaTrader 5 and attach it to a chart.';
const TOKEN_TITLE = 'Bridge token does not match';
const TOKEN_HINT =
  'MetaTrader 5 uses a different bridge token. Open the setup guide and choose Install and restart MT5.';
const CLOSED_GUIDE = 'guide closed';
const OPEN_GUIDE = 'guide open';

const CANDLE = candleOf({
  timeMs: 1,
  open: '1.0',
  high: '1.0',
  low: '1.0',
  close: '1.0',
  tickVolume: 1,
  spread: 0,
  realVolume: 0,
});

const PENDING_ANSWER = new Promise<never>(() => undefined);

interface DisconnectedCase {
  readonly name: string;
  readonly answer: unknown;
  readonly expectedMessage: string;
}

const DISCONNECTED_CASES: readonly DisconnectedCase[] = [
  {
    name: 'running without the EA',
    answer: { terminalProcess: 'running' },
    expectedMessage: 'MetaTrader 5 is running, but the EA is not connected.',
  },
  {
    name: 'not running',
    answer: { terminalProcess: 'not_running' },
    expectedMessage: 'MetaTrader 5 is not running.',
  },
  { name: 'as unknown', answer: { terminalProcess: 'unknown' }, expectedMessage: NOT_CONNECTED_MESSAGE },
  { name: 'as unanswered', answer: PENDING_ANSWER, expectedMessage: NOT_CONNECTED_MESSAGE },
];

interface WaitingCase {
  readonly name: string;
  readonly waitingTooLong: boolean;
  readonly guideOpen: boolean;
  readonly expected: string | undefined;
}

function makeWaitingCase(
  name: string,
  waitingTooLong: boolean,
  guideOpen: boolean,
  expected: string | undefined,
): WaitingCase {
  return { name, waitingTooLong, guideOpen, expected };
}

const WAITING_CASES: readonly WaitingCase[] = [
  makeWaitingCase('shown after a long wait with no guide', true, false, NOT_SENDING_DATA_MESSAGE),
  makeWaitingCase('hidden after a long wait while the guide is open', true, true, undefined),
  makeWaitingCase('hidden before a long wait with no guide', false, false, undefined),
  makeWaitingCase('hidden before a long wait while the guide is open', false, true, undefined),
];

let host: TauriHost | undefined;
let settingsActions: AppSettingsHandlers | undefined;

afterEach(() => {
  cleanup();
  host?.restore();
  host = undefined;
  settingsActions = undefined;
  vi.clearAllMocks();
  vi.useRealTimers();
});

function CaptureSettingsActions() {
  const actions = useAppSettingsActions();
  useEffect(() => {
    settingsActions = actions;
  }, [actions]);
  return null;
}

function GuideState() {
  return <span>{useSetupGuideOpen() ? OPEN_GUIDE : CLOSED_GUIDE}</span>;
}

function runSettingsAction(name: 'openSetupGuide' | 'closeSetupGuide'): void {
  const actions = settingsActions;
  if (actions === undefined) {
    throw new Error('The settings actions were not captured.');
  }
  act(() => {
    actions[name]();
  });
}

interface AppRig {
  readonly session: BridgeSession;
}

interface RenderOptions {
  readonly status?: BridgeStatus;
  readonly configure?: (session: BridgeSession) => void;
}

function renderInApp(children: ReactNode, options: RenderOptions = {}): AppRig {
  const session = createIsolatedBridgeSession();
  options.configure?.(session);
  if (options.status !== undefined) {
    session.stores.connection.setField('status', options.status);
  }
  render(
    <ErrorNotificationsProvider>
      <BridgeSessionScope session={session}>
        <AppSettingsProvider tauriAvailable={false}>
          <CaptureSettingsActions />
          {children}
          <ErrorNotifications />
        </AppSettingsProvider>
      </BridgeSessionScope>
    </ErrorNotificationsProvider>,
  );
  return { session };
}

/** Renders the surface beside the guide's state, presses its setup guide button and checks the guide opened. */
function openGuideFrom(surface: ReactNode): void {
  renderInApp(
    <>
      {surface}
      <GuideState />
    </>,
  );
  expect(screen.getByText(CLOSED_GUIDE)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open setup guide' }));
  expect(screen.getByText(OPEN_GUIDE)).not.toBeNull();
}

async function revealDisconnectedNotice(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12_000);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

// BridgeNotices
for (const waitingCase of WAITING_CASES) {
  test(`the not-sending-data notice is ${waitingCase.name}`, () => {
    renderInApp(<BridgeNotices waitingTooLong={waitingCase.waitingTooLong} />);
    if (waitingCase.guideOpen) {
      runSettingsAction('openSetupGuide');
    }
    if (waitingCase.expected === undefined) {
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
    } else {
      expect(screen.getByText(waitingCase.expected)).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Open setup guide' })).not.toBeNull();
    }
  });
}

test('a token mismatch notice names the different token and offers installing again', () => {
  renderInApp(<BridgeNotices waitingTooLong={false} />, {
    status: { state: 'protocol_error', tokenMismatch: true, message: OTHER_REFUSAL_MESSAGE },
  });

  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByText(TOKEN_MISMATCH_MESSAGE)).not.toBeNull();
  expect(screen.queryByText(OTHER_REFUSAL_MESSAGE)).toBeNull();
  expect(screen.getByRole('button', { name: 'Install again' })).not.toBeNull();
});

test('another refusal keeps its own message and offers installing again', () => {
  renderInApp(<BridgeNotices waitingTooLong={false} />, {
    status: { state: 'protocol_error', message: OTHER_REFUSAL_MESSAGE },
  });

  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByText(OTHER_REFUSAL_MESSAGE)).not.toBeNull();
  expect(screen.queryByText(TOKEN_MISMATCH_MESSAGE)).toBeNull();
  expect(screen.getByRole('button', { name: 'Install again' })).not.toBeNull();
});

test('pressing the notice action opens the setup guide', () => {
  openGuideFrom(<BridgeNotices waitingTooLong />);
});

for (const disconnectedCase of DISCONNECTED_CASES) {
  test(`the disconnected notice reports MetaTrader 5 ${disconnectedCase.name}`, async () => {
    vi.useFakeTimers();
    host = createTauriHost({ get_mt5_backend_status: () => disconnectedCase.answer });
    renderInApp(<BridgeNotices waitingTooLong={false} />, {
      configure: (session) => {
        session.stores.market.setField('latestCandle', CANDLE);
      },
    });

    await revealDisconnectedNotice();

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByText(disconnectedCase.expectedMessage)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Open setup guide' })).not.toBeNull();
  });
}

// BridgeSetupScreen
test('the setup screen shows the connect notice inside the setup region', () => {
  renderInApp(<BridgeSetupScreen />);

  expect(screen.getByRole('region', { name: 'MetaTrader 5 setup' })).not.toBeNull();
  expect(screen.getByText(CONNECT_TITLE)).not.toBeNull();
  expect(screen.getByText(CONNECT_HINT)).not.toBeNull();
});

test('the setup screen explains a token refusal and how to fix it', () => {
  renderInApp(<BridgeSetupScreen />, {
    configure: (session) => {
      session.stores.connection.setField('status', { state: 'protocol_error', tokenMismatch: true });
    },
  });

  expect(screen.getByText(TOKEN_TITLE)).not.toBeNull();
  expect(screen.getByText(TOKEN_HINT)).not.toBeNull();
});

test('the setup screen button opens the setup guide', () => {
  openGuideFrom(<BridgeSetupScreen />);
});

test('the setup screen preloads the guide once while mounted', () => {
  const rig = renderInApp(<BridgeSetupScreen />);

  expect(vi.mocked(preloadSetupGuide)).toHaveBeenCalledTimes(1);
  act(() => {
    rig.session.stores.connection.setField('status', { state: 'protocol_error', tokenMismatch: true });
  });
  expect(vi.mocked(preloadSetupGuide)).toHaveBeenCalledTimes(1);
  cleanup();
  expect(vi.mocked(preloadSetupGuide)).toHaveBeenCalledTimes(1);
});
