// @vitest-environment jsdom
import { Profiler } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrderTicketTickValue } from '../src/features/order-ticket/sizing/OrderTicketTickValue';
import type { RiskPreview } from '../src/shared/bridge/types';
import { createTauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, brokerSymbolOf } from './helpers/tradingData';

type Account = ReturnType<typeof accountOf>;
type BrokerSymbol = ReturnType<typeof brokerSymbolOf>;

const USD_ACCOUNT = accountOf({ currency: 'USD', currencyDigits: 2 });
const PLN_ACCOUNT = accountOf({ currency: 'PLN', currencyDigits: 2 });
const FX_INSTRUMENT = brokerSymbolOf({ tickValueProfit: '10' });
const US100_INSTRUMENT = brokerSymbolOf({ symbol: 'US100.pro', tickValueProfit: '8.26', tickValueCurrency: 'PLN' });
const PREVIEW_QUOTED_AT_MS = 1_700_000_000_000;
const RISK_UNITS_MODES = ['money', 'equity'] as const;
const UNUSABLE_VOLUMES = ['', '0', '-0.5'];

const RISK_PREVIEW: RiskPreview = {
  symbol: 'US100.pro',
  side: 'buy',
  draftVersion: 1,
  entry: '20000',
  stopLoss: '19990',
  riskBudget: '100',
  volume: '0.05',
  estimatedRisk: '100',
  estimatedMargin: '500',
  currency: 'PLN',
  quotedAtMs: PREVIEW_QUOTED_AT_MS,
};

const TICK_VALUE_CASES = [
  {
    name: 'renders the tick value of one lot in the account currency',
    instrument: FX_INSTRUMENT,
    account: USD_ACCOUNT,
    expected: '≈ 10 USD',
  },
  {
    name: 'renders an index tick value in the account currency',
    instrument: US100_INSTRUMENT,
    account: PLN_ACCOUNT,
    expected: '≈ 8.26 PLN',
  },
  {
    name: 'rounds a long tick value to eight significant digits',
    instrument: brokerSymbolOf({ tickValueProfit: '0.1234567891' }),
    account: USD_ACCOUNT,
    expected: '≈ 0.12345679 USD',
  },
  {
    name: 'drops insignificant zeroes from the tick value',
    instrument: brokerSymbolOf({ tickValueProfit: '8.2600000', tickValueCurrency: 'PLN' }),
    account: PLN_ACCOUNT,
    expected: '≈ 8.26 PLN',
  },
  {
    name: 'shows a dash for a zero tick value',
    instrument: brokerSymbolOf({ tickValueProfit: '0' }),
    account: USD_ACCOUNT,
    expected: '≈ — USD',
  },
  {
    name: 'shows a dash for a negative tick value',
    instrument: brokerSymbolOf({ tickValueProfit: '-1.5' }),
    account: USD_ACCOUNT,
    expected: '≈ — USD',
  },
];

const SCALED_VOLUME_CASES = [
  { volume: '0.01', expected: '≈ 0.0826 PLN' },
  { volume: '0.1', expected: '≈ 0.826 PLN' },
  { volume: '1', expected: '≈ 8.26 PLN' },
];

interface TickValueView {
  rig: ReturnType<typeof createTicketTree>;
  commits: () => number;
  text: () => string;
}

function tickValueText(container: HTMLElement): string {
  const value = container.querySelector('.ticket-tick-value');
  if (value !== null) {
    return value.textContent ?? '';
  }
  return container.querySelector('.ticket-hint')?.textContent ?? '';
}

function mountTickValue(): TickValueView {
  const rig = createTicketTree();
  let commits = 0;
  const countCommit = () => {
    commits += 1;
  };
  const { container } = render(
    <rig.Providers>
      <Profiler id="tick-value" onRender={countCommit}>
        <OrderTicketTickValue />
      </Profiler>
    </rig.Providers>,
  );
  return { rig, commits: () => commits, text: () => tickValueText(container) };
}

async function mountRow(instrument: BrokerSymbol, account: Account): Promise<TickValueView> {
  const view = mountTickValue();
  await view.rig.write(() => {
    view.rig.session.setInstrument(instrument);
    view.rig.session.setSnapshot({ symbol: instrument.symbol, complete: true, candles: [] });
    view.rig.session.setAccount(account);
  });
  return view;
}

async function mountRiskSizedRow(unitsMode: (typeof RISK_UNITS_MODES)[number]): Promise<TickValueView> {
  const view = await mountRow(US100_INSTRUMENT, PLN_ACCOUNT);
  await view.rig.write(() => {
    view.rig.stores.draft.setters.setUnitsMode(unitsMode);
    view.rig.stores.draft.setters.setRiskSide(RISK_PREVIEW.side);
    view.rig.stores.draft.setters.setOrderVolume(RISK_PREVIEW.volume);
    view.rig.stores.draft.setters.setVolumeManual(false);
  });
  return view;
}

async function expectNoExtraCommits(view: TickValueView, change: () => void): Promise<void> {
  const commitsBefore = view.commits();
  await view.rig.write(change);
  expect(view.commits()).toBe(commitsBefore);
}

/** A risk-sized row whose broker preview confirms the 0.05 lot draft. */
async function mountSettledRiskRow(): Promise<TickValueView> {
  const view = await mountRiskSizedRow('money');
  await view.rig.write(() => view.rig.stores.broker.setters.setRiskPreview(RISK_PREVIEW));
  expect(view.text()).toBe('≈ 0.413 PLN');
  return view;
}

/** One price tick as the risk runtime writes it: nothing confirms the draft, a new size is on its way. */
async function startSizingRefresh(view: TickValueView): Promise<void> {
  await view.rig.write(() => {
    view.rig.stores.broker.setters.setRiskPreview(undefined);
    view.rig.stores.broker.setters.setRiskProjection(undefined);
    view.rig.stores.broker.setters.setRiskError(undefined);
    view.rig.stores.broker.setters.setRiskLoading(true);
  });
}

describe('OrderTicketTickValue', () => {
  let host: ReturnType<typeof createTauriHost>;

  beforeEach(() => {
    host = createTauriHost();
  });

  afterEach(() => {
    cleanup();
    host.restore();
  });

  for (const testCase of TICK_VALUE_CASES) {
    it(testCase.name, async () => {
      const view = await mountRow(testCase.instrument, testCase.account);
      expect(view.text()).toBe(testCase.expected);
    });
  }

  it('fills in as instrument and account arrive', async () => {
    const view = mountTickValue();
    expect(view.text()).toBe('Instrument metadata unknown');

    await view.rig.write(() => view.rig.session.setInstrument(FX_INSTRUMENT));
    expect(view.text()).not.toBe('Instrument metadata unknown');

    await view.rig.write(() => view.rig.session.setAccount(USD_ACCOUNT));
    expect(view.text()).toBe('≈ 10 USD');
  });

  it('market field and new account object commit nothing', async () => {
    const view = await mountRow(FX_INSTRUMENT, USD_ACCOUNT);

    await expectNoExtraCommits(view, () => view.rig.session.setSymbolLoading(true));
    await expectNoExtraCommits(view, () => view.rig.session.setAccount({ ...USD_ACCOUNT }));
  });

  it('another account currency re-renders', async () => {
    const view = await mountRow(FX_INSTRUMENT, USD_ACCOUNT);
    const commitsBefore = view.commits();

    await view.rig.write(() => view.rig.session.setAccount({ ...PLN_ACCOUNT }));

    expect(view.commits()).toBeGreaterThan(commitsBefore);
    expect(view.text()).toBe('≈ — PLN');
  });

  for (const { volume, expected } of SCALED_VOLUME_CASES) {
    it(`scales the tick value of a ${volume} lot order`, async () => {
      const view = await mountRow(US100_INSTRUMENT, PLN_ACCOUNT);

      await view.rig.write(() => view.rig.stores.draft.setters.setOrderVolume(volume));

      expect(view.text()).toBe(expected);
    });
  }

  for (const volume of UNUSABLE_VOLUMES) {
    it(`shows no tick value for the unusable order volume '${volume}'`, async () => {
      const view = await mountRow(FX_INSTRUMENT, USD_ACCOUNT);

      await view.rig.write(() => view.rig.stores.draft.setters.setOrderVolume(volume));

      expect(view.text()).toBe('≈ — USD');
    });
  }

  for (const unitsMode of RISK_UNITS_MODES) {
    it(`waits for the ${unitsMode} risk sizing to confirm the volume`, async () => {
      const view = await mountRiskSizedRow(unitsMode);
      expect(view.text()).toBe('≈ — PLN');

      await view.rig.write(() => view.rig.stores.broker.setters.setRiskPreview(RISK_PREVIEW));
      expect(view.text()).toBe('≈ 0.413 PLN');

      await view.rig.write(() => view.rig.stores.broker.setters.setRiskError('Margin exceeded'));
      expect(view.text()).toBe('≈ — PLN');
    });
  }

  it('accepts a matching risk projection as well as a preview', async () => {
    const view = await mountRiskSizedRow('money');
    expect(view.text()).toBe('≈ — PLN');

    await view.rig.write(() => view.rig.stores.broker.setters.setRiskProjection(RISK_PREVIEW));

    expect(view.text()).toBe('≈ 0.413 PLN');
  });

  it('re-renders nothing while the entry, symbol state and account churn', async () => {
    const view = await mountRow(US100_INSTRUMENT, PLN_ACCOUNT);

    await expectNoExtraCommits(view, () => view.rig.stores.draft.setters.setEntry('20001'));
    await expectNoExtraCommits(view, () => view.rig.session.setSymbolLoading(true));
    await expectNoExtraCommits(view, () => view.rig.session.setAccount({ ...PLN_ACCOUNT }));
  });

  it('ignores broker sizing updates while the volume is entered by hand', async () => {
    const view = await mountRow(US100_INSTRUMENT, PLN_ACCOUNT);

    await expectNoExtraCommits(view, () => view.rig.stores.broker.setters.setRiskPreview(RISK_PREVIEW));
  });

  it('keeps the settled tick value while a new sizing is on its way', async () => {
    const view = await mountSettledRiskRow();

    await startSizingRefresh(view);

    expect(view.text()).toBe('≈ 0.413 PLN');
  });

  it('shows the tick value of the volume a projection settles on', async () => {
    const view = await mountSettledRiskRow();
    await startSizingRefresh(view);

    await view.rig.write(() => {
      view.rig.stores.broker.setters.setRiskProjection({ ...RISK_PREVIEW, volume: '0.06' });
      view.rig.stores.draft.setters.setOrderVolume('0.06');
    });

    expect(view.text()).toBe('≈ 0.4956 PLN');
  });

  it('keeps the settled tick value until the broker preview volume reaches the draft', async () => {
    const view = await mountSettledRiskRow();

    await view.rig.write(() => {
      view.rig.stores.broker.setters.setRiskProjection(undefined);
      view.rig.stores.broker.setters.setRiskLoading(false);
      view.rig.stores.broker.setters.setRiskPreview({ ...RISK_PREVIEW, volume: '0.07' });
    });

    expect(view.text()).toBe('≈ 0.413 PLN');
  });

  it('keeps the dash of a failed sizing while the next sizing is on its way', async () => {
    const view = await mountRiskSizedRow('money');
    await view.rig.write(() => view.rig.stores.broker.setters.setRiskError('Margin exceeded'));
    expect(view.text()).toBe('≈ — PLN');

    await startSizingRefresh(view);

    expect(view.text()).toBe('≈ — PLN');
  });

  it('shows a dash when the side changes during a sizing refresh', async () => {
    const view = await mountSettledRiskRow();
    await startSizingRefresh(view);

    await view.rig.write(() => view.rig.stores.draft.setters.setRiskSide('sell'));

    expect(view.text()).toBe('≈ — PLN');
  });

  it('shows a dash when the sizing is cleared without a refresh', async () => {
    const view = await mountSettledRiskRow();
    await startSizingRefresh(view);

    await view.rig.write(() => view.rig.stores.broker.setters.setRiskLoading(false));

    expect(view.text()).toBe('≈ — PLN');
  });
});
