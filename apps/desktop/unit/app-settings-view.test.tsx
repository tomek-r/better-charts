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
import type { AppSettingsData } from '../src/features/settings/appSettingsData';
import { SetupGuideStep } from '../src/features/settings/useAppSettings';
import type { BridgeState, BridgeStatus } from '../src/shared/bridge/types';
import { focusableElements } from '../src/shared/ui/dialog/focusCycle';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createAppSettingsData } from './helpers/appSettingsData';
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

/** Swaps in a backend whose app settings load answers `answer`. */
function answerSettingsWith(answer: AppSettingsData): void {
  host.restore();
  host = createTauriHost({
    get_app_settings: () => Promise.resolve(answer),
    list_mt5_installations: () => [],
  });
}

type SettingsActions = ReturnType<typeof useAppSettingsActions>;

/** What the settings store holds, as the last committed render read it. */
interface SettingsSnapshot {
  readonly view: AppSettingsViewState;
  readonly actions: SettingsActions;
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
function settingsTree(session: BridgeSession, children: ReactNode, tauriAvailable = false): ReactNode {
  return (
    <ErrorNotificationsProvider>
      <BridgeSessionScope session={session}>
        <AppSettingsProvider tauriAvailable={tauriAvailable}>{children}</AppSettingsProvider>
      </BridgeSessionScope>
    </ErrorNotificationsProvider>
  );
}

/** Publishes one bridge status, the way the bridge's heartbeat does. */
function publishConnection(session: BridgeSession, status: BridgeStatus): void {
  act(() => session.stores.connection.setters.setStatus(status));
}

interface SettingsRig {
  /** The store as the last committed render of the view read it. */
  read(): SettingsSnapshot;
  /** Publishes a bridge connection state, the way the bridge's heartbeat does. */
  connect(state: BridgeState): void;
  /** Publishes a whole status, e.g. one that carries a refusal. */
  publish(status: BridgeStatus): void;
}

/** The store and the bridge the way a mount hands them to a case. */
function settingsRig(session: BridgeSession, slot: SnapshotSlot): SettingsRig {
  return {
    read: () => readSnapshot(slot),
    connect: (state) => publishConnection(session, { state }),
    publish: (status) => publishConnection(session, status),
  };
}

interface SettingsViewOptions {
  /** Whether App settings talks to the backend, so a settings load can land. */
  readonly tauriAvailable?: boolean;
  /** A sibling of the settings view, e.g. the rest of the window the guide sets aside. */
  readonly sibling?: ReactNode;
}

/** Mounts the settings view over a bridge connection of its own. */
function mountSettingsView(options: SettingsViewOptions = {}): SettingsRig {
  const session = createSession();
  const { slot, capture } = createSnapshotSlot();
  render(
    settingsTree(
      session,
      <>
        {options.sibling}
        <AppSettingsView />
        <SettingsProbe onSnapshot={capture} />
      </>,
      options.tauriAvailable ?? false,
    ),
  );
  return settingsRig(session, slot);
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
    ...settingsRig(session, slot),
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

/** Asks the store to close the guide while the update lock holds and checks it stayed open. */
function expectLockedGuideStaysOpen(rig: SettingsRig): void {
  act(() => {
    rig.read().actions.closeSetupGuide();
  });
  expect(rig.read().view.setupGuideOpen).toBe(true);
}

/** Mounts the view, opens the guide and waits for its lazy chunk to show. */
async function mountOpenGuide(options: SettingsViewOptions = {}): Promise<SettingsRig> {
  const rig = mountSettingsView(options);
  openGuide(rig);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });
  return rig;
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

/** The guide's backdrop, which carries the dismissal a press on it runs. */
function guideBackdrop(): HTMLElement {
  const backdrop = document.querySelector<HTMLElement>('.setup-guide-backdrop');
  if (backdrop === null) {
    throw new Error('The guide stands on no backdrop.');
  }
  return backdrop;
}

/** Ends the guide's exit at once, as the animation end of its backdrop does in the window. */
function finishGuideExit(): void {
  fireEvent.animationEnd(guideBackdrop());
}

/** The sibling of the settings view a case places for the guide to set aside. */
function windowSibling(): Element | null {
  return document.querySelector('.window-sibling');
}

/** The step the guide's indicator marks as current. */
function currentGuideStep(): string | null {
  return document.querySelector('[aria-current="step"]')?.textContent ?? null;
}

/** Whether a keydown on `target` reaches a bubble listener the test adds on the window. */
function keydownReachesWindowBubble(target: Element, key: string): boolean {
  let reached = false;
  const listener = (): void => {
    reached = true;
  };
  window.addEventListener('keydown', listener);
  try {
    fireEvent.keyDown(target, { key });
  } finally {
    window.removeEventListener('keydown', listener);
  }
  return reached;
}

/** Presses Tab, or Shift+Tab, on whatever holds the focus, as the keyboard does. */
function pressTab(shiftKey = false): void {
  const active = document.activeElement;
  if (active === null) {
    throw new Error('No element holds the focus.');
  }
  fireEvent.keyDown(active, { key: 'Tab', shiftKey });
}

/** Appends a control outside the guide and gives it the focus, as a dialog mounting later does. */
function focusOutsideControl(): HTMLElement {
  const control = document.createElement('button');
  document.body.appendChild(control);
  control.focus();
  return control;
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

/** The refusal the bridge reports while an MT5 component is older than this app requires. */
const OUTDATED_COMPONENT_MESSAGE = 'App requires MT5 bridge version 1.012, but installed bridge version is 1.006.';
const OUTDATED_COMPONENT_DEFAULT_MESSAGE = 'MetaTrader 5 runs an outdated Better Charts component.';
const SETTINGS_CONFIGURATION_ERROR = 'The settings file is invalid.';

/** A live session that still reports the outdated component: no answer the setup may finish on. */
const OUTDATED_SESSION: BridgeStatus = {
  state: 'connected',
  componentOutdated: true,
  message: OUTDATED_COMPONENT_MESSAGE,
};

/** The reason the locked guide gives, which only a required update shows. */
function updateReasonShown(): boolean {
  return screen.queryByText(OUTDATED_COMPONENT_MESSAGE) !== null;
}

/** Mounts the view and locks it with the outdated component, returning the rig once the guide is up. */
async function mountLockedGuide(): Promise<SettingsRig> {
  const rig = mountSettingsView();
  rig.publish(OUTDATED_SESSION);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });
  return rig;
}

/** Mounts the view locked by the outdated component, waiting for the reason its guide gives to show. */
async function lockWindow(): Promise<SettingsRig> {
  const rig = await mountLockedGuide();
  await screen.findByText(OUTDATED_COMPONENT_MESSAGE);
  return rig;
}

test('an outdated MT5 component opens the guide with its reason and no close button', async () => {
  const rig = await mountLockedGuide();

  expect(updateReasonShown()).toBe(true);
  expect(screen.queryByRole('button', { name: 'Close setup guide' })).toBeNull();
  expect(rig.read().view.setupGuideOpen).toBe(true);
});

test('a locked guide ignores Escape and the store closing it', async () => {
  const rig = await mountLockedGuide();

  fireEvent.keyDown(window, { key: 'Escape' });
  expect(rig.read().view.setupGuideOpen).toBe(true);

  expectLockedGuideStaysOpen(rig);
  expect(screen.queryByRole('heading', { name: 'Set up the MT5 bridge' })).not.toBeNull();
});

test('an outdated MT5 component closes an open App settings dialog at once', async () => {
  const rig = await openSettingsView();
  expect(screen.queryByRole('heading', { name: 'App settings' })).not.toBeNull();

  rig.publish(OUTDATED_SESSION);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });

  expect(screen.queryByRole('heading', { name: 'App settings' })).toBeNull();
  expect(rig.read().view.isOpen).toBe(false);
  expect(rig.read().view.closing).toBe(false);
  expect(rig.read().view.setupGuideOpen).toBe(true);
});

test('openSettings does nothing while the outdated MT5 lock holds the window', async () => {
  const rig = await mountLockedGuide();

  await act(async () => {
    rig.read().actions.openSettings();
  });

  expect(rig.read().view.isOpen).toBe(false);
  expect(screen.queryByRole('heading', { name: 'App settings' })).toBeNull();
  expect(updateReasonShown()).toBe(true);
});

test('a connected session without the refusal clears the reason and finishes the setup', async () => {
  const rig = await mountLockedGuide();

  rig.connect('connected');

  expect(rig.read().view.setupGuideFinishing).toBe(true);
  expect(updateReasonShown()).toBe(false);
});

test('a connected session that still carries the refusal finishes nothing', () => {
  const rig = openGuideWhileConnecting();

  rig.publish(OUTDATED_SESSION);

  expectGuideNotFinishing(rig);
  expect(rig.read().view.setupGuideOpen).toBe(true);
});

test('the same refusal locks the guide again once the update had settled', async () => {
  const rig = await mountLockedGuide();
  rig.connect('connected');
  expect(rig.read().view.setupGuideFinishing).toBe(true);

  rig.publish(OUTDATED_SESSION);

  expect(rig.read().view.setupGuideFinishing).toBe(false);
  expect(rig.read().view.setupCompleteShown).toBe(false);
  expect(updateReasonShown()).toBe(true);
  expect(screen.queryByRole('button', { name: 'Close setup guide' })).toBeNull();
});

test('a guide with no reason still closes by its button, Escape and a backdrop press', async () => {
  const rig = mountSettingsView();
  openGuide(rig);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });

  fireEvent.click(screen.getByRole('button', { name: 'Close setup guide' }));
  finishGuideExit();
  expect(rig.read().view.setupGuideOpen).toBe(false);

  openGuide(rig);
  fireEvent.keyDown(window, { key: 'Escape' });
  finishGuideExit();
  expect(rig.read().view.setupGuideOpen).toBe(false);

  openGuide(rig);
  const backdrop = guideBackdrop();
  fireEvent.pointerDown(backdrop);
  fireEvent.click(backdrop);
  finishGuideExit();
  expect(rig.read().view.setupGuideOpen).toBe(false);
});

test('a locked guide stops keydowns outside it while an unlocked one lets them bubble', async () => {
  const rig = await mountOpenGuide();
  expect(keydownReachesWindowBubble(document.body, 'a')).toBe(true);

  rig.publish(OUTDATED_SESSION);
  await screen.findByText(OUTDATED_COMPONENT_MESSAGE);
  expect(keydownReachesWindowBubble(document.body, 'a')).toBe(false);
  expect(keydownReachesWindowBubble(screen.getByRole('dialog'), 'a')).toBe(true);
});

test('the guide backdrop is locked only while the update lock holds the window', async () => {
  const rig = await mountOpenGuide();
  expect(guideBackdrop().classList.contains('setup-guide-backdrop-standalone')).toBe(true);
  expect(guideBackdrop().classList.contains('is-locked')).toBe(false);

  rig.publish(OUTDATED_SESSION);
  await screen.findByText(OUTDATED_COMPONENT_MESSAGE);
  expect(guideBackdrop().classList.contains('setup-guide-backdrop')).toBe(true);
  expect(guideBackdrop().classList.contains('setup-guide-backdrop-standalone')).toBe(true);
  expect(guideBackdrop().classList.contains('is-locked')).toBe(true);
});

test('a locked guide marks its backdrop as the window lock and finishing lifts it', async () => {
  const rig = mountSettingsView({ sibling: <div className="window-sibling" /> });
  rig.publish(OUTDATED_SESSION);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });
  // The lock covers the window without unmounting it, so the window around the guide stays mounted.
  expect(windowSibling()).not.toBeNull();
  expect(guideBackdrop().hasAttribute('data-window-lock')).toBe(true);

  rig.connect('connected');
  expect(rig.read().view.setupGuideFinishing).toBe(true);
  expect(guideBackdrop().hasAttribute('data-window-lock')).toBe(false);
});

test('a standalone guide is portalled straight under the body', async () => {
  await mountOpenGuide();

  expect(guideBackdrop().parentElement).toBe(document.body);
});

test('a guide opened inside App settings stays in the settings dialog', async () => {
  const rig = await openSettingsView();
  openGuide(rig);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });

  expect(guideBackdrop().parentElement).not.toBe(document.body);
});

test('ending the lock keeps the guide element that held the window', async () => {
  const rig = await lockWindow();
  const guide = screen.getByRole('dialog');

  rig.connect('connected');

  expect(screen.getByRole('dialog')).toBe(guide);
});

test('a locked guide cycles the Tab focus inside it in both directions', async () => {
  await lockWindow();
  const guide = screen.getByRole('dialog');
  const stops = focusableElements(guide).length;

  pressTab();
  const start = document.activeElement;
  expect(guide.contains(start)).toBe(true);

  // A full walk forwards and a full walk backwards both come back to the stop they started from.
  for (let press = 1; press < stops; press += 1) {
    pressTab();
    expect(guide.contains(document.activeElement)).toBe(true);
  }
  pressTab();
  expect(document.activeElement).toBe(start);

  for (let press = 0; press < stops; press += 1) {
    pressTab(true);
    expect(guide.contains(document.activeElement)).toBe(true);
  }
  expect(document.activeElement).toBe(start);
});

test('a locked guide takes the focus back from outside it and an unlocked one leaves it alone', async () => {
  const rig = await lockWindow();

  const outside = focusOutsideControl();
  expect(document.activeElement).toBe(screen.getByRole('dialog'));

  rig.connect('connected');
  outside.focus();
  expect(document.activeElement).toBe(outside);
  outside.remove();
});

test('a guide that unmounts leaves no key or focus listener behind', async () => {
  await lockWindow();
  cleanup();

  expect(keydownReachesWindowBubble(document.body, 'a')).toBe(true);
  const outside = focusOutsideControl();
  expect(document.activeElement).toBe(outside);
  outside.remove();
});

test('a locked guide is described by its update reason and marked as a modal dialog', async () => {
  await mountLockedGuide();
  const dialog = screen.getByRole('dialog');
  const describedBy = dialog.getAttribute('aria-describedby');
  if (describedBy === null) {
    throw new Error('The locked guide names no description.');
  }
  expect(document.getElementById(describedBy)?.textContent).toBe(OUTDATED_COMPONENT_MESSAGE);
  expect(dialog.hasAttribute('data-modal-dialog')).toBe(true);
});

test('an unlocked guide has no update description and is not a modal dialog', async () => {
  await mountOpenGuide();
  const dialog = screen.getByRole('dialog');
  expect(dialog.getAttribute('aria-describedby')).toBeNull();
  expect(dialog.hasAttribute('data-modal-dialog')).toBe(false);
});

test('a guide locked again after the update finished starts at its first step', async () => {
  const rig = await mountLockedGuide();
  act(() => {
    rig.read().actions.showSetupGuideStep(SetupGuideStep.Connect);
  });
  expect(currentGuideStep()).toBe('Connect');

  expectLockedGuideStaysOpen(rig);

  act(() => {
    rig.read().actions.finishMt5Update();
  });
  rig.connect('connected');
  if (rig.read().view.setupGuideOpen) {
    if (rig.read().view.setupGuideFinishing) {
      finishGuideExit();
    } else {
      act(() => {
        rig.read().actions.closeSetupGuide();
      });
    }
  }
  expect(rig.read().view.setupGuideOpen).toBe(false);

  rig.publish(OUTDATED_SESSION);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });
  expect(currentGuideStep()).toBe('Find MetaTrader 5');
});

test('a bridge refusal without a message names the outdated Better Charts component', async () => {
  const rig = mountSettingsView();
  rig.publish({ state: 'connected', componentOutdated: true });
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });

  expect(screen.getByText(OUTDATED_COMPONENT_DEFAULT_MESSAGE)).not.toBeNull();
});

test('a settings configuration error opens App settings', async () => {
  answerSettingsWith(createAppSettingsData({ configurationError: SETTINGS_CONFIGURATION_ERROR }));
  mountSettingsView({ tauriAvailable: true });

  expect(await screen.findByRole('heading', { name: 'App settings' })).not.toBeNull();
});

test('a settings configuration error does not open App settings while locked', async () => {
  answerSettingsWith(createAppSettingsData({ configurationError: SETTINGS_CONFIGURATION_ERROR }));
  const rig = mountSettingsView({ tauriAvailable: true });
  rig.publish(OUTDATED_SESSION);
  await screen.findByRole('heading', { name: 'Set up the MT5 bridge' });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(screen.queryByRole('heading', { name: 'App settings' })).toBeNull();
  expect(rig.read().view.isOpen).toBe(false);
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
