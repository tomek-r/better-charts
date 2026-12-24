import { createElement, Fragment, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createFieldStore, useStoreField, useFieldSetterSelector } from '../../src/shared/store/fieldStore';
import { createBridgeSessionStores, createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { useOrderTicketSizingActions } from '../../src/features/order-ticket/sizing/useOrderTicketSizingActions';
import { createOrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';

interface FieldStoreHarnessWindow extends Window {
  __fieldStoreNotifications: { first: number; second: number };
  __fieldStoreSetterMetrics: { writerRenders: number; stableAcrossRenders: boolean };
}

const getHarnessWindow = () => window as unknown as FieldStoreHarnessWindow;
let cleanupHarness: (() => void) | undefined;

export function mountFieldStoreHarness(): void {
  const firstStore = createFieldStore({ count: 0 });
  const secondStore = createFieldStore({ count: 10 });
  const sizingStores = createOrderTicketStores();
  const notifications = { first: 0, second: 0 };
  const setterMetrics = { writerRenders: 0, stableAcrossRenders: true };
  const unsubscribeFirst = firstStore.subscribe(() => notifications.first++);
  const unsubscribeSecond = secondStore.subscribe(() => notifications.second++);

  function Counter({ id, store }: { id: string; store: typeof firstStore }) {
    const [count, setCount] = useStoreField(store, 'count');
    return createElement(
      'button',
      { 'data-testid': id, onClick: () => setCount((previous) => previous + 1) },
      String(count),
    );
  }

  function WriteOnlyCounter({ store }: { store: typeof firstStore }) {
    const setters = useFieldSetterSelector(store, (availableSetters) => ({ setCount: availableSetters.setCount }));
    const previousSetters = useRef(setters);
    const [localVersion, setLocalVersion] = useState(0);
    setterMetrics.writerRenders++;
    setterMetrics.stableAcrossRenders &&=
      previousSetters.current === setters && previousSetters.current.setCount === setters.setCount;
    previousSetters.current = setters;
    return createElement(
      Fragment,
      null,
      createElement(
        'button',
        { 'data-testid': 'write-only-counter', onClick: () => setters.setCount((value) => value + 1) },
        'write',
      ),
      createElement(
        'button',
        { 'data-testid': 'rerender-writer', onClick: () => setLocalVersion((value) => value + 1) },
        String(localVersion),
      ),
    );
  }

  function SizingCommandConsumer() {
    const [bridgeStores] = useState(() => createBridgeSessionStores(createSharedBridgeStores()));
    const { applyUnitsMode, setRiskAmountFromInput } = useOrderTicketSizingActions(
      sizingStores,
      bridgeStores,
      () => undefined,
    );
    const [result, setResult] = useState('ready');
    return createElement(
      Fragment,
      null,
      createElement(
        'button',
        {
          'data-testid': 'run-sizing-commands',
          onClick: () => {
            applyUnitsMode('equity');
            setRiskAmountFromInput('150');
            const equityInput = sizingStores.draft.getState().riskAmount;
            applyUnitsMode('money');
            setRiskAmountFromInput('50');
            applyUnitsMode('units');
            const finalState = sizingStores.draft.getState();
            setResult(`${equityInput}:${finalState.unitsMode}:${finalState.riskAmount}`);
          },
        },
        'Run sizing commands',
      ),
      createElement('output', { 'data-testid': 'sizing-command-result' }, result),
    );
  }

  const container = document.createElement('div');
  container.id = 'field-store-harness';
  document.body.append(container);
  const root = createRoot(container);
  // Renders synchronously so the spec can query the DOM at once; act() is for test runners, not a real browser.
  flushSync(() => {
    root.render(
      createElement(
        Fragment,
        null,
        createElement(Counter, { id: 'first-counter', store: firstStore }),
        createElement(Counter, { id: 'second-counter', store: secondStore }),
        createElement(WriteOnlyCounter, { store: firstStore }),
        createElement(SizingCommandConsumer),
      ),
    );
  });

  firstStore.setField('count', 0);
  getHarnessWindow().__fieldStoreNotifications = notifications;
  getHarnessWindow().__fieldStoreSetterMetrics = setterMetrics;
  cleanupHarness = () => {
    root.unmount();
    unsubscribeFirst();
    unsubscribeSecond();
    container.remove();
    cleanupHarness = undefined;
  };
}

export function unmountFieldStoreHarness(): void {
  cleanupHarness?.();
}
