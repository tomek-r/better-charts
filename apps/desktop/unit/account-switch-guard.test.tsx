// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { AccountSwitchGuard } from '../src/features/account-switch/AccountSwitchGuard';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createSharedBridgeStores, type BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { PositionDrag } from '../src/features/chart/engine/trading/positionOverlayTypes';
import { ExecutionProvider } from '../src/features/execution/ExecutionProvider';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import { createOpenChart, type OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields } from '../src/features/open-charts/openChartsStore';
import { OrderTicketProvider } from '../src/features/order-ticket/OrderTicketProvider';
import type { AccountSnapshot, BridgeStatus, PendingModification } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { accountOf, connectedStatusOf } from './helpers/tradingData';

/** The demo account the app connects to first; every switch below starts from it. */
const FIRST_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '19219321',
  brokerServer: 'Broker-Demo',
  equity: '10050.00',
  currencyDigits: undefined,
});

/** The login and the server of the account the switches below move to. */
const SWITCHED_LOGIN = '19219322';
const SWITCHED_SERVER = 'Broker-Real';

/** The real account the bridge switches to: another login, another server, another environment. */
const SWITCHED_ACCOUNT: AccountSnapshot = {
  ...FIRST_ACCOUNT,
  accountLogin: SWITCHED_LOGIN,
  brokerServer: SWITCHED_SERVER,
  accountTradeModeName: 'real',
};

/** The drag the previous account's chart overlay still had in flight. */
const LEFTOVER_DRAG: PositionDrag = { kind: 'sl', id: '5001', price: 1.084, money: '-$12.00' };

/** The modification the chart still awaited from the previous account. */
const LEFTOVER_MODIFICATION: PendingModification = {
  kind: 'positionClose',
  summary: 'close 5001',
  targetId: '5001',
};

/** The last price the staged order widget of the previous account painted. */
const LEFTOVER_STAGED_PRICE = 1.086;

/** What one chart still holds of the account that left: its staged widget price, its drag and its draft. */
interface ChartLeftovers {
  readonly stagedPrice: number | undefined;
  readonly drag: PositionDrag | null;
  readonly pending: PendingModification | undefined;
}

/** What a silent identity leaves on a chart: the staged widget, the drag and the awaited modification. */
const KEPT: ChartLeftovers = {
  stagedPrice: LEFTOVER_STAGED_PRICE,
  drag: LEFTOVER_DRAG,
  pending: LEFTOVER_MODIFICATION,
};

/** What a switch leaves on a chart: nothing the previous account staged, dragged or awaited. */
const DROPPED: ChartLeftovers = { stagedPrice: undefined, drag: null, pending: undefined };

/** One environment the switched-to account reports: what it carries and the words its notice earns. */
type EnvironmentCase = readonly [name: string, environment: Partial<AccountSnapshot>, words: string];

/** Every environment a switch notice names, with the words it puts between "switched to" and the login. */
const MESSAGE_CASES: readonly EnvironmentCase[] = [
  ['a demo account', { accountTradeModeName: 'demo' }, 'Demo '],
  ['a contest account', { accountTradeModeName: 'contest' }, 'Contest '],
  ['a real account', { accountTradeModeName: 'real' }, 'Real '],
  ['a raw demo trade mode', { accountTradeMode: 0 }, 'Demo '],
  ['an unknown environment', {}, ''],
];

/** One field of the account identity changed on its own, or left missing. */
type IdentityCase = readonly [name: string, fields: Partial<AccountSnapshot>];

/** A login or a server differing on its own: each is a switch of the old account's ticket. */
const IDENTITY_CHANGES: readonly IdentityCase[] = [
  ['a new login on the same server', { accountLogin: SWITCHED_LOGIN }],
  ['a new server on the same login', { brokerServer: SWITCHED_SERVER }],
];

/** An account that cannot name a switch, so the first complete account after it is still the first one. */
const INCOMPLETE_IDENTITIES: readonly IdentityCase[] = [
  ['an account without a login', { accountLogin: '' }],
  ['an account without a server', { brokerServer: '' }],
];

/** The line the switch dialog shows under the account: its text, class and algo-trading state. */
interface AlgoNotice {
  readonly text: string;
  readonly className: string;
  readonly dataState: string;
}

/** What the dialog says of an EA that advertised algo trading. */
const ALGO_ENABLED: AlgoNotice = {
  text: 'Algo trading is enabled',
  className: 'account-switch-algo',
  dataState: 'enabled',
};

/** What it says of an EA that disabled algo trading or never reported the permission. */
const ALGO_DISABLED: AlgoNotice = {
  text: 'Turn on Algo Trading in MT5 in order to send orders',
  className: 'account-switch-algo warn',
  dataState: 'disabled',
};

/** One algo-trading permission the EA can advertise, and the line it earns in the notice. */
type AlgoCase = readonly [name: string, tradingEnabled: boolean | undefined, shows: AlgoNotice];

const ALGO_CASES: readonly AlgoCase[] = [
  ['enabled', true, ALGO_ENABLED],
  ['disabled', false, ALGO_DISABLED],
  ['not reported', undefined, ALGO_DISABLED],
];

interface GuardRig {
  /** The account store the window's charts share, where the bridge publishes the connected account. */
  readonly accountStore: BridgeSessionStores['account'];
  /** The charts the window has open, oldest first. */
  readonly charts: readonly OpenChart[];
  /** Publishes the account the bridge connected to; undefined is the disconnect that clears it. */
  connect(account: AccountSnapshot | undefined): void;
  /** Publishes the bridge status the notice reads its algo-trading permission from. */
  publishStatus(status: BridgeStatus): void;
  /** Unmounts the notice and the window it was mounted in. */
  unmount(): void;
}

/** The host each case runs against; switching the account must never talk to it. */
let host: TauriHost;

/** The page's own reduced-motion query, put back after every case that fakes it. */
const pageMatchMedia = window.matchMedia;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: pageMatchMedia });
});

/** Makes the modal's reduced-motion query answer "no preference", so its exit waits for the animation to end. */
function keepExitAnimation(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: false, media: query }) as unknown as MediaQueryList,
  });
}

/** Mounts the guard in the window the app mounts it in: open charts over one bridge, ticket and execution. */
function renderGuard(chartCount = 1): GuardRig {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const charts = Array.from({ length: chartCount }, (_, index) =>
    createOpenChart({ shared, key: `chart-${index + 1}` }),
  );
  const openChartsStore = createFieldStore<OpenChartsFields>({
    charts,
    activeKey: charts[0].key,
    group: undefined,
    groups: [],
  });
  const [active] = charts;
  const mounted = render(
    <ErrorNotificationsProvider>
      <OpenChartsScope store={openChartsStore}>
        <ChartWorkspaceScope workspace={active.workspace}>
          <BridgeSessionScope session={active.session}>
            <ExecutionProvider>
              <OrderTicketProvider>
                <AccountSwitchGuard />
              </OrderTicketProvider>
            </ExecutionProvider>
          </BridgeSessionScope>
        </ChartWorkspaceScope>
      </OpenChartsScope>
    </ErrorNotificationsProvider>,
  );
  const accountStore = active.session.stores.account;
  return {
    accountStore,
    charts,
    connect: (account) => {
      act(() => {
        accountStore.setters.setAccount(account);
      });
    },
    publishStatus: (status) => {
      act(() => {
        active.session.stores.connection.setters.setStatus(status);
      });
    },
    unmount: () => mounted.unmount(),
  };
}

/** Reads what one chart still holds of the account that left. */
function leftoversOf(chart: OpenChart): ChartLeftovers {
  return {
    stagedPrice: chart.workspace.stagedOrderState.current.currentPrice,
    drag: chart.workspace.positionOverlayState.current.drag,
    pending: chart.workspace.fieldStore.getState().pendingModification,
  };
}

/**
 * Leaves the previous account behind: its live drag and awaited draft on every open chart, and the staged
 * widget's price on the active chart alone, since that is the one chart the window's ticket paints it on.
 */
function leaveAccountLeftovers(rig: GuardRig): void {
  const [active] = rig.charts;
  act(() => {
    active.workspace.stagedOrderState.current.currentPrice = LEFTOVER_STAGED_PRICE;
    for (const chart of rig.charts) {
      chart.workspace.positionOverlayState.current.drag = LEFTOVER_DRAG;
      chart.workspace.setPendingModification(LEFTOVER_MODIFICATION);
    }
  });
}

/** Every open chart's leftovers, as a switch or a silent identity leaves them. */
function leftoversOfWindow(rig: GuardRig): ChartLeftovers[] {
  return rig.charts.map(leftoversOf);
}

/** Asserts the switch notice on screen is the one `message` names. */
function expectNotice(message: string): void {
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('heading').textContent).toBe(message);
}

/** Asserts the window shows no switch notice. */
function expectNoNotice(): void {
  expect(screen.queryByRole('dialog')).toBeNull();
}

/**
 * Asserts a silent identity: no notice, and every chart still holds what the account that left had staged, dragged
 * and awaited.
 */
function expectSilentIdentity(rig: GuardRig): void {
  expectNoNotice();
  expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => KEPT));
}

/** A chart controller whose repaint drops the account, the way a disconnect lands mid-reset. */
function droppingAccount(accountStore: BridgeSessionStores['account']): ChartController {
  return { refreshOverlays: () => accountStore.setters.setAccount(undefined) } as unknown as ChartController;
}

test('a window that has not connected to an account yet shows no notice and keeps the ticket', () => {
  const rig = renderGuard();
  leaveAccountLeftovers(rig);

  expectSilentIdentity(rig);
});

test('the first account of a run is not a switch: no notice and no reset', () => {
  const rig = renderGuard();
  leaveAccountLeftovers(rig);

  rig.connect(FIRST_ACCOUNT);

  expectSilentIdentity(rig);
});

test('an account switch announces the new account and resets the ticket of the old one', () => {
  const rig = renderGuard();
  leaveAccountLeftovers(rig);
  rig.connect(FIRST_ACCOUNT);

  rig.connect(SWITCHED_ACCOUNT);

  expectNotice(`Account was switched to Real ${SWITCHED_LOGIN}`);
  expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => DROPPED));
  expect(host.calls).toEqual([]);
});

for (const [name, environment, words] of MESSAGE_CASES) {
  test(`the notice of a switch to ${name} names its environment before the login`, () => {
    const rig = renderGuard();
    rig.connect(FIRST_ACCOUNT);

    rig.connect({ ...FIRST_ACCOUNT, accountLogin: SWITCHED_LOGIN, ...environment });

    expectNotice(`Account was switched to ${words}${SWITCHED_LOGIN}`);
  });
}

for (const [name, changed] of IDENTITY_CHANGES) {
  test(`${name} is a switch: the old ticket is reset and the new account announced`, () => {
    const rig = renderGuard();
    leaveAccountLeftovers(rig);
    rig.connect(FIRST_ACCOUNT);

    rig.connect({ ...FIRST_ACCOUNT, ...changed });

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => DROPPED));
  });
}

for (const [name, incomplete] of INCOMPLETE_IDENTITIES) {
  test(`${name} names no identity, so the first complete account is not a switch`, () => {
    const rig = renderGuard();
    leaveAccountLeftovers(rig);

    rig.connect({ ...FIRST_ACCOUNT, ...incomplete });
    rig.connect(FIRST_ACCOUNT);

    expectSilentIdentity(rig);
  });
}

test('a reconnect to the same account after a disconnect is silent and keeps the ticket', () => {
  const rig = renderGuard();
  leaveAccountLeftovers(rig);
  rig.connect(FIRST_ACCOUNT);

  rig.connect(undefined);
  rig.connect(FIRST_ACCOUNT);

  expectSilentIdentity(rig);
});

test('every open chart drops what it still awaited from the account that left', () => {
  const rig = renderGuard(2);
  leaveAccountLeftovers(rig);
  rig.connect(FIRST_ACCOUNT);

  rig.connect(SWITCHED_ACCOUNT);

  expect(rig.charts).toHaveLength(2);
  expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => DROPPED));
});

for (const [name, tradingEnabled, shows] of ALGO_CASES) {
  test(`the notice speaks of algo trading the way the EA advertised it: ${name}`, () => {
    const rig = renderGuard();
    rig.connect(FIRST_ACCOUNT);
    rig.publishStatus(connectedStatusOf({ tradingEnabled, marketSession: undefined }));

    rig.connect(SWITCHED_ACCOUNT);

    const algoLine = screen.getByRole('status');
    expect(algoLine.textContent).toBe(shows.text);
    expect(algoLine.className).toBe(shows.className);
    expect(algoLine.getAttribute('data-algo-trading')).toBe(shows.dataState);
  });
}

test('the open notice keeps showing the account the bridge publishes live', () => {
  const rig = renderGuard();
  rig.connect(FIRST_ACCOUNT);
  rig.connect(SWITCHED_ACCOUNT);
  leaveAccountLeftovers(rig);

  rig.connect({ ...SWITCHED_ACCOUNT, balance: '250.00' });

  // The same login and server stay the same account: a balance tick is no second switch.
  expectNotice(`Account was switched to Real ${SWITCHED_LOGIN}`);
  expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => KEPT));
  expect(screen.getByText('250.00 USD')).toBeTruthy();
  expect(screen.getByText(SWITCHED_SERVER)).toBeTruthy();
});

test('Dismiss closes the notice once its exit animation ends', () => {
  const rig = renderGuard();
  rig.connect(FIRST_ACCOUNT);
  rig.connect(SWITCHED_ACCOUNT);
  keepExitAnimation();

  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('presentation').className).toBe('modal-dialog-backdrop is-closing');

  fireEvent.animationEnd(screen.getByRole('presentation'));

  expectNoNotice();
});

test('a switch whose account the bridge drops while it resets shows no notice for that account', () => {
  const rig = renderGuard();
  leaveAccountLeftovers(rig);
  rig.connect(FIRST_ACCOUNT);
  rig.charts[0].workspace.chart.current = droppingAccount(rig.accountStore);

  rig.connect(SWITCHED_ACCOUNT);

  expectNoNotice();
  expect(leftoversOfWindow(rig)).toStrictEqual(rig.charts.map(() => DROPPED));
});

test('a guard that unmounted stops reacting to the account', () => {
  const rig = renderGuard();
  rig.connect(FIRST_ACCOUNT);
  rig.connect(SWITCHED_ACCOUNT);

  rig.unmount();
  rig.connect(FIRST_ACCOUNT);

  expectNoNotice();
});
