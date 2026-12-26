// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useStoreField } from '../src/shared/store/fieldStore';
import { createTicketTree } from './helpers/ticketTree';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  accountOf,
  brokerSymbolOf,
  candleOf,
  connectedStatusOf,
  filledDraftOf,
  marketSnapshotOf,
  orderCheckOf,
  portfolioOf,
  positionOf,
  quoteOf,
  riskPreviewOf,
  testSymbolOf,
} from './helpers/tradingData';

interface BuilderCase {
  readonly name: string;
  readonly build: () => object;
  readonly changed: () => unknown;
  readonly expected: unknown;
}

const BUILDER_CASES: readonly BuilderCase[] = [
  {
    name: 'broker symbol',
    build: () => brokerSymbolOf(),
    changed: () => brokerSymbolOf({ digits: 3 }).digits,
    expected: 3,
  },
  {
    name: 'test symbol',
    build: () => testSymbolOf(),
    changed: () => testSymbolOf({ symbol: 'OTHER' }).symbol,
    expected: 'OTHER',
  },
  {
    name: 'account',
    build: () => accountOf(),
    changed: () => accountOf({ accountLogin: '999999' }).accountLogin,
    expected: '999999',
  },
  {
    name: 'quote',
    build: () => quoteOf('TEST', '100.00', '100.20'),
    changed: () => quoteOf('TEST', '100.00', '100.20', { last: '100.10' }).last,
    expected: '100.10',
  },
  {
    name: 'candle',
    build: () => candleOf(),
    changed: () => candleOf({ close: '1.09000' }).close,
    expected: '1.09000',
  },
  {
    name: 'market snapshot',
    build: () => marketSnapshotOf(),
    changed: () => marketSnapshotOf({ complete: false }).complete,
    expected: false,
  },
  {
    name: 'order check',
    build: () => orderCheckOf(),
    changed: () => orderCheckOf({ checkPassed: false }).checkPassed,
    expected: false,
  },
  {
    name: 'risk preview',
    build: () => riskPreviewOf(),
    changed: () => riskPreviewOf({ rr: '3.00' }).rr,
    expected: '3.00',
  },
  {
    name: 'position',
    build: () => positionOf(),
    changed: () => positionOf({ volume: '2' }).volume,
    expected: '2',
  },
  {
    name: 'portfolio',
    build: () => portfolioOf(),
    changed: () => portfolioOf({ capturedAtMs: 99 }).capturedAtMs,
    expected: 99,
  },
  {
    name: 'connection status',
    build: () => connectedStatusOf(),
    changed: () => connectedStatusOf({ state: 'disconnected' }).state,
    expected: 'disconnected',
  },
  {
    name: 'filled draft',
    build: () => filledDraftOf(),
    changed: () => filledDraftOf({ orderVolume: '2' }).orderVolume,
    expected: '2',
  },
];

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

for (const builderCase of BUILDER_CASES) {
  test(`the ${builderCase.name} builder returns a fresh object that takes its changes`, () => {
    const first = builderCase.build();
    const second = builderCase.build();

    expect(first).not.toBe(second);
    expect(builderCase.changed()).toEqual(builderCase.expected);
  });
}

function VolumeReader({ label }: { readonly label: string }) {
  const stores = useOrderTicketStores();
  const [volume] = useStoreField(stores.draft, 'orderVolume');
  return <p>{`${label} ${volume}`}</p>;
}

test('the ticket tree mounts a child, hands out its stores and writes through them', () => {
  let handedOut: OrderTicketStores | undefined;
  const tree = createTicketTree({
    onStores: (stores) => {
      handedOut = stores;
    },
  });
  const { Providers } = tree;
  render(
    <Providers>
      <VolumeReader label="First" />
    </Providers>,
  );

  expect(handedOut).toBe(tree.stores);
  expect(screen.getByText('First 1')).toBeDefined();

  tree.write(() => {
    tree.stores.draft.setField('orderVolume', '0.25');
  });

  expect(screen.getByText('First 0.25')).toBeDefined();
});

test('two ticket trees do not share state', () => {
  const first = createTicketTree();
  const second = createTicketTree();
  const FirstProviders = first.Providers;
  const SecondProviders = second.Providers;
  render(
    <>
      <FirstProviders>
        <VolumeReader label="First" />
      </FirstProviders>
      <SecondProviders>
        <VolumeReader label="Second" />
      </SecondProviders>
    </>,
  );

  expect(first.stores).not.toBe(second.stores);
  first.write(() => {
    first.stores.draft.setField('orderVolume', '0.40');
  });

  expect(screen.getByText('First 0.40')).toBeDefined();
  expect(screen.getByText('Second 1')).toBeDefined();
});
