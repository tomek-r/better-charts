// @vitest-environment jsdom
import { cleanup, render, renderHook } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  OrderTicketStoresContext,
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { MessageBoundary } from './helpers/messageBoundary';
import { TicketAppProviders } from './helpers/ticketAppProviders';

/** The exact text a ticket hook reports when no OrderTicketProvider sits above it. */
const CONTEXT_ERROR = 'Order ticket hooks must be used inside OrderTicketProvider.';

/** One render's reading: what the two hooks hand out beside what the provider put in the context. */
interface TicketReading {
  readonly hookStores: OrderTicketStores;
  readonly hookActions: TicketActions;
  readonly injectedStores: OrderTicketStores;
  readonly injectedActions: TicketActions;
}

/** Reads the ticket both ways, so one assertion compares the hooks' answer with the context's value. */
function useTicketReading(): TicketReading {
  const injection = useContext(OrderTicketStoresContext);
  const hookStores = useOrderTicketStores();
  const hookActions = useOrderTicketActions();
  if (injection === null) {
    throw new Error('the OrderTicketProvider injected no ticket');
  }
  return { hookStores, hookActions, injectedStores: injection.stores, injectedActions: injection.actions };
}

test('the ticket hooks hand out the stores and actions the provider injected', () => {
  const { result } = renderHook(useTicketReading, { wrapper: TicketAppProviders });

  expect(result.current.hookStores).toBe(result.current.injectedStores);
  expect(result.current.hookActions).toBe(result.current.injectedActions);
});

/** Calls the stores hook the way a component outside the ticket provider would. */
function StoresHookOutsideProvider(): null {
  useOrderTicketStores();
  return null;
}

/** Calls the actions hook the way a component outside the ticket provider would. */
function ActionsHookOutsideProvider(): null {
  useOrderTicketActions();
  return null;
}

/** One ticket hook, named for the report, with the component that calls it without any provider. */
const OUTSIDE_PROVIDER_CASES: readonly { readonly name: string; readonly Probe: () => null }[] = [
  { name: 'useOrderTicketStores', Probe: StoresHookOutsideProvider },
  { name: 'useOrderTicketActions', Probe: ActionsHookOutsideProvider },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

for (const ticketCase of OUTSIDE_PROVIDER_CASES) {
  test(`${ticketCase.name} reports the missing ticket provider with its exact message`, () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { container } = render(
      <MessageBoundary>
        <ticketCase.Probe />
      </MessageBoundary>,
    );

    expect(container.textContent).toBe(CONTEXT_ERROR);
  });
}
