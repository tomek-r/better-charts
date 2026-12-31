// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsScope, useChartSettings } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import { createChartSettingsRecord } from '../src/features/chart/chartSettings/chartSettingsRecord';
import { scalesAppearanceOf } from '../src/features/chart/chartSettings/scalesAppearanceSetting';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { ActiveChartWindowKeys } from '../src/features/open-charts/chart-grid/ActiveChartWindowKeys';
import { AppSettingsProvider, useAppSettingsActions } from '../src/features/settings/AppSettingsProvider';
import type { AppSettingsData } from '../src/features/settings/appSettingsData';
import type { BridgeStatus, MT5BridgeSettings } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The bridge settings the host answers the window's one load with; no case sends it another command. */
const BRIDGE_SETTINGS: MT5BridgeSettings = {
  token: 'bridge-token',
  address: 'http://127.0.0.1:8765',
  maxFrameBytes: 2_097_152,
  tradingEnabled: false,
  autoStartMt5: false,
  terminalPath: '',
  winePrefix: '',
  wineBinary: '',
  configPath: '',
};

/** The app settings a window loads on the computer it runs on. */
function settingsOn(platform: AppSettingsData['platform']): AppSettingsData {
  return {
    mt5BridgeSettings: BRIDGE_SETTINGS,
    configured: true,
    firstLaunch: false,
    platform,
    overriddenKeys: [],
    detectedFields: [],
    configurationError: null,
  };
}

/** The platform a case saves while the window is mounted, so its keys follow the new computer. */
const MACOS_SETTINGS = settingsOn('macos');

/** The message of a protocol error nothing else explains: the one the window tells the user about. */
const PROTOCOL_MESSAGE = 'Bridge protocol error: unexpected frame.';

const PROTOCOL_ERROR: BridgeStatus = { state: 'protocol_error', message: PROTOCOL_MESSAGE };

/** The statuses that raise no toast: a setup screen, a notice of their own or no message already covers them. */
const QUIET_STATUSES: readonly { readonly name: string; readonly status: BridgeStatus }[] = [
  {
    name: 'a bridge still disconnected',
    status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
  },
  { name: 'a protocol error the bridge told nothing about', status: { state: 'protocol_error' } },
  { name: 'a token mismatch', status: { state: 'protocol_error', tokenMismatch: true, message: PROTOCOL_MESSAGE } },
  {
    name: 'an outdated bridge component',
    status: { state: 'protocol_error', componentOutdated: true, message: PROTOCOL_MESSAGE },
  },
  { name: 'a connected session', status: { state: 'connected', message: PROTOCOL_MESSAGE } },
  {
    name: 'a connected session with an outdated history reader',
    status: { state: 'connected', componentOutdated: true, message: PROTOCOL_MESSAGE },
  },
];

/** One press the window may see, and whether it resets the chart view on macOS and on the other platforms. */
interface KeyPressCase {
  readonly name: string;
  readonly press: KeyboardEventInit;
  readonly resetsOnMacos: boolean;
  readonly resetsElsewhere: boolean;
}

const KEY_PRESSES: readonly KeyPressCase[] = [
  { name: 'Ctrl+R', press: { code: 'KeyR', ctrlKey: true }, resetsOnMacos: false, resetsElsewhere: true },
  { name: 'Option+R', press: { code: 'KeyR', altKey: true }, resetsOnMacos: true, resetsElsewhere: false },
  {
    name: 'Option+Ctrl+R',
    press: { code: 'KeyR', altKey: true, ctrlKey: true },
    resetsOnMacos: false,
    resetsElsewhere: false,
  },
  {
    name: 'Ctrl+Shift+R',
    press: { code: 'KeyR', ctrlKey: true, shiftKey: true },
    resetsOnMacos: false,
    resetsElsewhere: false,
  },
  { name: 'Shift+R', press: { code: 'KeyR', shiftKey: true }, resetsOnMacos: false, resetsElsewhere: false },
  {
    name: 'Ctrl+Cmd+R',
    press: { code: 'KeyR', ctrlKey: true, metaKey: true },
    resetsOnMacos: false,
    resetsElsewhere: false,
  },
  { name: 'Cmd+R', press: { code: 'KeyR', metaKey: true }, resetsOnMacos: false, resetsElsewhere: false },
  { name: 'R on its own', press: { code: 'KeyR' }, resetsOnMacos: false, resetsElsewhere: false },
  { name: 'Ctrl+A', press: { code: 'KeyA', ctrlKey: true }, resetsOnMacos: false, resetsElsewhere: false },
  { name: 'Option+A', press: { code: 'KeyA', altKey: true }, resetsOnMacos: false, resetsElsewhere: false },
];

/** The computers a window runs on; an unknown platform, before the settings load, takes the non-macOS key. */
const WINDOW_PLATFORMS: readonly {
  readonly name: string;
  readonly platform: AppSettingsData['platform'] | undefined;
  readonly macos: boolean;
}[] = [
  { name: 'macOS', platform: 'macos', macos: true },
  { name: 'Linux', platform: 'linux', macos: false },
  { name: 'an unknown platform', platform: undefined, macos: false },
];

/** The settings action the fixture offers, which moves the mounted window to a Mac. */
const SWITCH_PLATFORM_LABEL = 'switch the platform to macOS';

/** The text field the window's keys must stand aside for: it owns every key typed into it. */
const VOLUME_FIELD_LABEL = 'Order volume';

/** The text the price axis readout shows while it grows upwards, and while it grows downwards. */
const UPRIGHT_AXIS_TEXT = 'the price axis is upright';
const INVERTED_AXIS_TEXT = 'the price axis is inverted';

/** The host each case talks to: the settings load is the only command any of them sends. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ get_app_settings: () => settingsOn('linux') });
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Saves the macOS settings into the store, so the mounted window learns the computer it runs on changed. */
function SwitchPlatformButton() {
  const { saved } = useAppSettingsActions();
  return (
    <button type="button" onClick={() => saved(MACOS_SETTINGS)}>
      {SWITCH_PLATFORM_LABEL}
    </button>
  );
}

/** The price axis direction the chart's Option+I shortcut edits, as the chart's own settings draw it. */
function PriceAxisReadout() {
  const { settings } = useChartSettings();
  const inverted = scalesAppearanceOf(settings.scales).invertScale;
  return <span>{inverted ? INVERTED_AXIS_TEXT : UPRIGHT_AXIS_TEXT}</span>;
}

/** What one mounted window offers a case: the chart it resets and the connection it follows. */
interface WindowRig {
  /** How many times the window asked the chart to reset its view. */
  readonly resets: { count: number };
  /** The connection store the bridge publishes its status into. */
  readonly connection: BridgeSession['stores']['connection'];
  /** The chart the window resets the view of; empty unless the case opened one. */
  readonly chart: ChartWorkspace['chart'];
}

/** What a case wants set up before the window mounts. */
interface WindowSetup {
  /** The status the connection store holds; the disconnected start the app shows when absent. */
  readonly status?: BridgeStatus | undefined;
  /** The computer the settings answer names; absent leaves the settings unloaded, so nobody knows it. */
  readonly platform?: AppSettingsData['platform'] | undefined;
  /** Whether the chart has a controller whose view the window can reset. */
  readonly chartOpen?: boolean | undefined;
}

/** The key press as the page reports it: it bubbles to the window's listeners and can be cancelled. */
function keyDownEvent(press: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...press });
}

/** Presses a key on `target`, letting React flush whatever the listeners changed. */
function pressKey(target: EventTarget, press: KeyboardEventInit): KeyboardEvent {
  const event = keyDownEvent(press);
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** One press and the errors its listeners raised, however the page reported them. */
interface PressOutcome {
  readonly event: KeyboardEvent;
  readonly errors: readonly unknown[];
}

/** Presses a key and collects every error a listener raised while the press was handled. */
function pressCollectingPageErrors(target: EventTarget, press: KeyboardEventInit): PressOutcome {
  const errors: unknown[] = [];
  const collect = (errorEvent: ErrorEvent) => {
    errors.push(errorEvent.error);
    errorEvent.preventDefault();
  };
  const event = keyDownEvent(press);
  window.addEventListener('error', collect);
  try {
    act(() => {
      try {
        target.dispatchEvent(event);
      } catch (error: unknown) {
        errors.push(error);
      }
    });
  } finally {
    window.removeEventListener('error', collect);
  }
  return { event, errors };
}

/** Answers the settings load with `settings`, so the mounted window learns the computer it runs on. */
function answerSettingsLoad(settings: AppSettingsData): void {
  host.replies.get_app_settings = () => settings;
}

/** Lets the settings load the provider starts on mount answer before a case presses a key. */
async function settleSettingsLoad(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/**
 * Mounts the window's keys on a chart of its own, with the connection status, the computer and the chart
 * controller the case wants, beside the surfaces a user sees their outcome on: the toasts, the price axis's
 * direction, the ticket's volume field and the settings button that moves the window to another computer.
 */
async function renderWindowKeys(setup: WindowSetup = {}): Promise<WindowRig> {
  const workspace = createChartWorkspace();
  const resets = { count: 0 };
  if (setup.chartOpen === true) {
    workspace.chart.current = {
      resetChartView: () => {
        resets.count += 1;
      },
    } as unknown as ChartController;
  }
  const session = createIsolatedBridgeSession({ workspace });
  if (setup.status !== undefined) {
    session.stores.connection.setField('status', setup.status);
  }
  const settings = setup.platform === undefined ? undefined : settingsOn(setup.platform);
  if (settings !== undefined) {
    answerSettingsLoad(settings);
  }
  const record = createChartSettingsRecord();
  render(
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={record}>
            <AppSettingsProvider tauriAvailable={settings !== undefined}>
              <ActiveChartWindowKeys />
              <ErrorNotifications />
              <PriceAxisReadout />
              <SwitchPlatformButton />
              <input aria-label={VOLUME_FIELD_LABEL} />
            </AppSettingsProvider>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>,
  );
  await settleSettingsLoad();
  return { resets, connection: session.stores.connection, chart: workspace.chart };
}

/**
 * Mounts the window on an open chart and presses its reset shortcut, which the window must answer by
 * consuming the press and resetting the chart view once.
 */
async function pressResetShortcutOnOpenChart(): Promise<WindowRig> {
  const rig = await renderWindowKeys({ platform: 'linux', chartOpen: true });
  const press = pressKey(window, { code: 'KeyR', ctrlKey: true });

  expect(press.defaultPrevented).toBe(true);
  expect(rig.resets.count).toBe(1);
  return rig;
}

test('a protocol error nothing else explains is raised as the one toast of the window', async () => {
  await renderWindowKeys({ platform: 'linux', status: PROTOCOL_ERROR });

  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('alert').textContent).toBe(PROTOCOL_MESSAGE);
});

for (const quiet of QUIET_STATUSES) {
  test(`the window raises no toast for ${quiet.name}`, async () => {
    await renderWindowKeys({ platform: 'linux', status: quiet.status });

    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
}

test('a protocol error the bridge publishes after the window mounts is raised as a toast', async () => {
  const rig = await renderWindowKeys({ platform: 'linux' });
  expect(screen.queryAllByRole('alert')).toHaveLength(0);

  act(() => {
    rig.connection.setField('status', PROTOCOL_ERROR);
  });

  expect(screen.getByRole('alert').textContent).toBe(PROTOCOL_MESSAGE);
});

for (const platformCase of WINDOW_PLATFORMS) {
  test(`the window resets the chart view on ${platformCase.name} only for its own reset shortcut`, async () => {
    const rig = await renderWindowKeys({ platform: platformCase.platform, chartOpen: true });

    for (const keyPress of KEY_PRESSES) {
      const resetsView = platformCase.macos ? keyPress.resetsOnMacos : keyPress.resetsElsewhere;
      const before = rig.resets.count;
      const event = pressKey(window, keyPress.press);

      expect(rig.resets.count - before, keyPress.name).toBe(resetsView ? 1 : 0);
      expect(event.defaultPrevented, keyPress.name).toBe(resetsView);
    }
  });
}

test('the reset shortcut typed into a text field leaves the chart and the field their own', async () => {
  const rig = await renderWindowKeys({ platform: 'linux', chartOpen: true });
  const volume = screen.getByLabelText(VOLUME_FIELD_LABEL);

  const typed = pressKey(volume, { code: 'KeyR', ctrlKey: true });
  expect(typed.defaultPrevented).toBe(false);
  expect(rig.resets.count).toBe(0);

  const outside = pressKey(window, { code: 'KeyR', ctrlKey: true });
  expect(outside.defaultPrevented).toBe(true);
  expect(rig.resets.count).toBe(1);
});

test('the reset shortcut of a window with no chart controller is consumed and raises nothing', async () => {
  const rig = await renderWindowKeys({ platform: 'linux' });

  const { event, errors } = pressCollectingPageErrors(window, { code: 'KeyR', ctrlKey: true });

  expect(event.defaultPrevented).toBe(true);
  expect(errors).toEqual([]);
  expect(rig.chart.current).toBeNull();
});

test('a window that unmounts stops answering the keyboard', async () => {
  const rig = await pressResetShortcutOnOpenChart();

  cleanup();

  const unhandled = pressKey(window, { code: 'KeyR', ctrlKey: true });
  expect(unhandled.defaultPrevented).toBe(false);
  expect(rig.resets.count).toBe(1);
});

test('a platform the settings save while the window is mounted moves its reset shortcut with it', async () => {
  const rig = await pressResetShortcutOnOpenChart();

  fireEvent.click(screen.getByRole('button', { name: SWITCH_PLATFORM_LABEL }));

  const option = pressKey(window, { code: 'KeyR', altKey: true });
  expect(option.defaultPrevented).toBe(true);
  expect(rig.resets.count).toBe(2);
  const control = pressKey(window, { code: 'KeyR', ctrlKey: true });
  expect(control.defaultPrevented).toBe(false);
  expect(rig.resets.count).toBe(2);
});

test('the window keeps the price scale shortcut of the chart it belongs to', async () => {
  await renderWindowKeys({ platform: 'linux' });
  expect(screen.queryByText(UPRIGHT_AXIS_TEXT)).not.toBeNull();
  expect(screen.queryByText(INVERTED_AXIS_TEXT)).toBeNull();

  const pressed = pressKey(window, { code: 'KeyI', altKey: true });

  expect(pressed.defaultPrevented).toBe(true);
  expect(screen.queryByText(UPRIGHT_AXIS_TEXT)).toBeNull();
  expect(screen.queryByText(INVERTED_AXIS_TEXT)).not.toBeNull();
});
