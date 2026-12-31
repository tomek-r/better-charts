// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import {
  AppSettingsProvider,
  useAppSettingsActions,
  useAppSettingsView,
  type AppSettingsViewState,
} from '../src/features/settings/AppSettingsProvider';
import { AppSettingsView } from '../src/features/settings/AppSettingsView';
import { OneClickTradingSection } from '../src/features/settings/OneClickTradingSection';
import { SettingsCheckboxField, SettingsTextField } from '../src/features/settings/SettingsTextField';
import type { AppSettingsHandlers } from '../src/features/settings/useAppSettings';
import type { BridgeState } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** No settings load ever lands, so a case only shows the store's own state; the guide finds no MT5 folder. */
const HOST_REPLIES = {
  get_app_settings: () => Promise.reject(new Error('no settings in this case')),
  list_mt5_installations: () => [],
};

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost(HOST_REPLIES);
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** What the settings store holds, as the last committed render read it. */
interface SettingsSnapshot {
  readonly view: AppSettingsViewState;
  readonly actions: AppSettingsHandlers;
}

/** Where a case's probe snapshot lands, so the case reads the store without a provider of its own. */
interface SnapshotSlot {
  current: SettingsSnapshot | null;
}

/**
 * A slot and the callback that fills it: a probe hands its snapshot over instead of writing the
 * prop it was given, which react-hooks/immutability forbids.
 */
function createSnapshotSlot(): { slot: SnapshotSlot; capture: (snapshot: SettingsSnapshot) => void } {
  const slot: SnapshotSlot = { current: null };
  return {
    slot,
    capture: (snapshot) => {
      slot.current = snapshot;
    },
  };
}

/** Reads the store the way a settings consumer does, so a case can drive it and see what it holds. */
function SettingsProbe({ onSnapshot }: { onSnapshot: (snapshot: SettingsSnapshot) => void }): null {
  const view = useAppSettingsView();
  const actions = useAppSettingsActions();
  useEffect(() => {
    onSnapshot({ actions, view });
  }, [actions, onSnapshot, view]);
  return null;
}

/** The snapshot of the last committed render. */
function readSnapshot(slot: SnapshotSlot): SettingsSnapshot {
  if (slot.current === null) {
    throw new Error('The settings probe has not committed a render.');
  }
  return slot.current;
}

/** A bridge session of its own, so each case publishes its own connection states. */
function createSession(): BridgeSession {
  return createIsolatedBridgeSession();
}

/** The providers App settings runs in: error notices, one chart's bridge session and the settings store. */
function settingsTree(session: BridgeSession, children: ReactNode): ReactNode {
  return (
    <ErrorNotificationsProvider>
      <BridgeSessionScope session={session}>
        <AppSettingsProvider tauriAvailable={false}>{children}</AppSettingsProvider>
      </BridgeSessionScope>
    </ErrorNotificationsProvider>
  );
}

/** Publishes one bridge connection state, the way the bridge's heartbeat does. */
function publishConnection(session: BridgeSession, state: BridgeState): void {
  act(() => session.stores.connection.setters.setStatus({ state }));
}

interface SettingsRig {
  /** The store as the last committed render of the view read it. */
  read(): SettingsSnapshot;
  /** Publishes a bridge connection state, the way the bridge's heartbeat does. */
  connect(state: BridgeState): void;
}

/** Mounts the settings view over a bridge connection of its own. */
function mountSettingsView(): SettingsRig {
  const session = createSession();
  const { slot, capture } = createSnapshotSlot();
  render(
    settingsTree(
      session,
      <>
        <AppSettingsView />
        <SettingsProbe onSnapshot={capture} />
      </>,
    ),
  );
  return {
    read: () => readSnapshot(slot),
    connect: (state) => publishConnection(session, state),
  };
}

interface StrictSettingsRig extends SettingsRig {
  /** Mounts the view in a later commit, so it first renders with the guide already open. */
  showView(): void;
}

/** Mounts the settings provider in Strict Mode, the view joining once a case asks for it. */
function mountStrictSettingsView(): StrictSettingsRig {
  const session = createSession();
  const { slot, capture } = createSnapshotSlot();
  const tree = (withView: boolean) => (
    <StrictMode>
      {settingsTree(
        session,
        <>
          {withView && <AppSettingsView />}
          <SettingsProbe onSnapshot={capture} />
        </>,
      )}
    </StrictMode>
  );
  const { rerender } = render(tree(false));
  return {
    read: () => readSnapshot(slot),
    connect: (state) => publishConnection(session, state),
    showView: () => rerender(tree(true)),
  };
}

/** Mounts the view and opens the settings dialog, the state every dialog case starts from. */
async function openSettingsView(): Promise<SettingsRig> {
  const rig = mountSettingsView();
  await act(async () => {
    rig.read().actions.openSettings();
  });
  return rig;
}

/** The nav row of one settings category. */
function categoryRow(title: string): HTMLElement {
  return screen.getByRole('button', { name: title });
}

/** The icon drawn beside a nav row's title. */
function categoryIcon(title: string): Element {
  const icon = categoryRow(title).querySelector('.settings-nav-icon');
  if (icon === null) {
    throw new Error(`The ${title} row draws no icon.`);
  }
  return icon;
}

/** The switch that asks before closing a tab, wherever the dialog currently shows it. */
function askBeforeClosingTabSwitch(): HTMLElement | null {
  return screen.queryByRole('checkbox', { name: 'Ask before closing a tab' });
}

/** Opens the setup guide the way a surface does, through the store's handlers. */
function openGuide(rig: SettingsRig): void {
  act(() => {
    rig.read().actions.openSetupGuide();
  });
}

/** Mounts the view and opens the guide while the bridge is still connecting, the state it waits through. */
function openGuideWhileConnecting(): SettingsRig {
  const rig = mountSettingsView();
  rig.connect('connecting');
  openGuide(rig);
  return rig;
}

/** The guide has not finished setup: it stays open and the finished screen is not shown. */
function expectGuideNotFinishing(rig: SettingsRig): void {
  expect(rig.read().view.setupGuideFinishing).toBe(false);
  expect(rig.read().view.setupCompleteShown).toBe(false);
}

// ---- AppSettingsView.tsx ----

test('settings that are open show the settings dialog', async () => {
  await openSettingsView();

  expect(screen.queryByRole('heading', { name: 'App settings' })).not.toBeNull();
});

test('the question before closing a tab is set on the Tabs page only', async () => {
  await openSettingsView();
  expect(askBeforeClosingTabSwitch()).toBeNull();

  fireEvent.click(categoryRow('Tabs'));
  expect(askBeforeClosingTabSwitch()).not.toBeNull();
  expect(categoryIcon('Tabs').querySelector('svg')).not.toBeNull();

  fireEvent.click(categoryRow('Appearance'));
  expect(askBeforeClosingTabSwitch()).toBeNull();
});

test('a guide opened with no settings dialog beneath it stands alone on the window', async () => {
  const rig = mountSettingsView();
  openGuide(rig);
  const guide = await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });

  expect(guide).not.toBeNull();
  expect(screen.queryByRole('heading', { name: 'App settings' })).toBeNull();
});

test('the guide finishes the setup when the bridge connects while it is open', () => {
  const rig = openGuideWhileConnecting();
  rig.connect('connected');

  expect(rig.read().view.setupGuideFinishing).toBe(true);
  expect(rig.read().view.setupCompleteShown).toBe(false);
});

test('a guide opened on an already connected bridge stays open', () => {
  const rig = mountSettingsView();
  rig.connect('connected');
  openGuide(rig);

  expectGuideNotFinishing(rig);
});

/** The states that are still no connection: the guide waits through each of them. */
const NOT_CONNECTED: readonly BridgeState[] = ['disconnected', 'protocol_error'];

for (const state of NOT_CONNECTED) {
  test(`the guide stays open when the bridge reports ${state}`, () => {
    const rig = openGuideWhileConnecting();
    rig.connect(state);

    expectGuideNotFinishing(rig);
  });
}

/** Ways a connection can land with no guide open: the guide never opened, and after it closed again. */
const GUIDE_CLOSED_CASES: readonly { name: string; openThenClose: boolean }[] = [
  { name: 'a connection with the guide never opened', openThenClose: false },
  { name: 'a connection after the guide closed', openThenClose: true },
];

for (const closed of GUIDE_CLOSED_CASES) {
  test(`${closed.name} completes nothing`, () => {
    const rig = closed.openThenClose ? openGuideWhileConnecting() : mountSettingsView();
    if (closed.openThenClose) {
      act(() => {
        rig.read().actions.closeSetupGuide();
      });
    }
    rig.connect('connected');

    expect(rig.read().view.setupCompleteShown).toBe(false);
    expect(rig.read().view.setupGuideFinishing).toBe(false);
  });
}

test('a guide that first renders on an already connected bridge never starts the finished screen', () => {
  const rig = mountStrictSettingsView();
  rig.connect('connected');
  openGuide(rig);
  rig.showView();

  expectGuideNotFinishing(rig);
});

// ---- OneClickTradingSection.tsx ----

test('the trading section shows the one-click trading switch', () => {
  render(<OneClickTradingSection />);

  expect(screen.queryByRole('heading', { name: 'One-click trading' })).not.toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'One-click trading' })).not.toBeNull();
});

// ---- SettingsTextField.tsx ----

/** A text field wired to its own state, the way App settings drives one. */
function TextFieldHarness(): ReactNode {
  const [address, setAddress] = useState('');
  return <SettingsTextField label="Address" value={address} onChange={setAddress} />;
}

/** A checkbox row wired to its own state, the way App settings drives one. */
function CheckboxHarness(): ReactNode {
  const [shown, setShown] = useState(false);
  return <SettingsCheckboxField label="Show token" checked={shown} onChange={setShown} />;
}

test('a text field shows its label, its no-spellcheck input and the change typed into it', () => {
  render(<TextFieldHarness />);
  const address = screen.getByRole<HTMLInputElement>('textbox', { name: 'Address' });

  expect(address.getAttribute('spellcheck')).toBe('false');
  expect(address.value).toBe('');
  fireEvent.change(address, { target: { value: '127.0.0.1:8765' } });
  expect(address.value).toBe('127.0.0.1:8765');
});

test('a checkbox row shows its label and the toggle pressed on it', () => {
  render(<CheckboxHarness />);
  const showToken = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Show token' });

  expect(showToken.checked).toBe(false);
  fireEvent.click(showToken);
  expect(showToken.checked).toBe(true);
});
