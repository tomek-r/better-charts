// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { OrderTicketTickValue } from '../src/features/order-ticket/sizing/OrderTicketTickValue';
import type { AccountSnapshot, BrokerSymbol } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { accountOf, brokerSymbolOf } from './helpers/tradingData';

afterEach(cleanup);

/** The hint the row shows in place of a value while no instrument metadata has arrived. */
const INSTRUMENT_HINT = 'Instrument metadata unknown';

/** The account the bridge publishes: US dollars, the currency the instruments below quote tick values in. */
const USD_ACCOUNT: AccountSnapshot = accountOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo' });

/** The same account in euros: this currency prices none of the instruments' USD tick values. */
const EUR_ACCOUNT: AccountSnapshot = { ...USD_ACCOUNT, currency: 'EUR' };

/** A five-digit FX symbol quoting its per-lot tick value in USD; `overrides` adjusts only what a case cares about. */
function fxInstrument(overrides: Partial<BrokerSymbol>): BrokerSymbol {
  return brokerSymbolOf({
    tickValueProfit: '1.23456789123',
    tickValueLoss: '1.00000',
    volumeMax: '100',
    fillingMode: 0,
    orderMode: 0,
    tradeExecution: 0,
    tradeMode: 0,
    ...overrides,
  });
}

/** The instrument whose tick value the row rounds to eight significant digits. */
const FX_INSTRUMENT = fxInstrument({});
/** The instrument whose tick value eight-digit precision pads with zeros the row must not print. */
const PADDED_INSTRUMENT = fxInstrument({ tickValueProfit: '2.5' });
/** The instrument that reports no tick value, as an EA from before those fields existed does. */
const NO_TICK_VALUE_INSTRUMENT = fxInstrument({ tickValueProfit: null });

/** One mounted Tick value row: the bridge session it reads and how often it committed. */
interface TickValueRig {
  readonly session: BridgeSession;
  readonly commits: { count: number };
}

/** Mounts the row on a bridge session of its own, so a case can publish an instrument and an account to it. */
function renderTickValue(): TickValueRig {
  const session = createIsolatedBridgeSession();
  const commits = { count: 0 };
  const countCommit = (): void => {
    commits.count += 1;
  };
  render(
    <Profiler id="tick-value" onRender={countCommit}>
      <BridgeSessionScope session={session}>
        <OrderTicketTickValue />
      </BridgeSessionScope>
    </Profiler>,
  );
  return { session, commits };
}

/** Publishes one instrument and one account to the mounted row, the way the bridge's own frames do. */
function publish(rig: TickValueRig, instrument: BrokerSymbol | undefined, account: AccountSnapshot | undefined): void {
  act(() => {
    rig.session.setInstrument(instrument);
    rig.session.setAccount(account);
  });
}

/**
 * One state of the two stores the row reads and what it must show there: the bold tick value's whole
 * text and the hint's, each null where the row shows the other.
 */
type TickValueCase = readonly [
  name: string,
  instrument: BrokerSymbol | undefined,
  account: AccountSnapshot | undefined,
  value: string | null,
  hint: string | null,
];

const TICK_VALUE_CASES: readonly TickValueCase[] = [
  ['a USD instrument on a USD account', FX_INSTRUMENT, USD_ACCOUNT, '≈ 1.2345679 USD', null],
  ['a tick value padded by eight-digit precision', PADDED_INSTRUMENT, USD_ACCOUNT, '≈ 2.5 USD', null],
  ['a USD instrument on a EUR account', FX_INSTRUMENT, EUR_ACCOUNT, '≈ — EUR', null],
  // No currency follows the em dash, so a value with no account ends on the space its slot holds.
  ['a USD instrument with no account', FX_INSTRUMENT, undefined, '≈ — ', null],
  ['an instrument reporting no tick value', NO_TICK_VALUE_INSTRUMENT, USD_ACCOUNT, '≈ — USD', null],
  ['no instrument yet', undefined, USD_ACCOUNT, null, INSTRUMENT_HINT],
];

for (const [name, instrument, account, value, hint] of TICK_VALUE_CASES) {
  test(`the tick value row for ${name}`, () => {
    const rig = renderTickValue();

    publish(rig, instrument, account);

    // Each part is found by its collapsed text, then pinned to every space the row prints and to its class.
    const valueNode = value === null ? null : screen.getByText(value.trim());
    expect(valueNode?.textContent ?? null, 'tick value').toBe(value);
    expect(valueNode?.className ?? null, 'tick value class').toBe(value === null ? null : 'ticket-tick-value');
    const hintNode = screen.queryByText(INSTRUMENT_HINT);
    expect(hintNode?.textContent ?? null, 'hint').toBe(hint);
    expect(hintNode?.className ?? null, 'hint class').toBe(hint === null ? null : 'ticket-hint');
  });
}

test('the row fills in as the instrument and then the account arrive', () => {
  const rig = renderTickValue();
  expect(screen.queryByText(INSTRUMENT_HINT)?.textContent ?? null, 'hint').toBe(INSTRUMENT_HINT);

  publish(rig, FX_INSTRUMENT, undefined);
  expect(screen.getByText('≈ —').textContent, 'tick value without an account').toBe('≈ — ');

  publish(rig, FX_INSTRUMENT, USD_ACCOUNT);
  expect(screen.getByText('≈ 1.2345679 USD').textContent, 'tick value').toBe('≈ 1.2345679 USD');
});

test('a market field and a new account object the row never reads commit nothing', () => {
  const rig = renderTickValue();
  publish(rig, FX_INSTRUMENT, USD_ACCOUNT);
  const committed = rig.commits.count;

  act(() => {
    rig.session.setSymbolLoading(true);
    rig.session.setAccount({ ...USD_ACCOUNT });
  });

  expect(rig.commits.count, 'commits').toBe(committed);
  expect(screen.getByText('≈ 1.2345679 USD').textContent, 'tick value').toBe('≈ 1.2345679 USD');
});

test('another account currency re-renders the row with the currency the account now names', () => {
  const rig = renderTickValue();
  publish(rig, FX_INSTRUMENT, USD_ACCOUNT);

  act(() => {
    rig.session.setAccount(EUR_ACCOUNT);
  });

  expect(screen.getByText('≈ — EUR').textContent, 'tick value').toBe('≈ — EUR');
});
