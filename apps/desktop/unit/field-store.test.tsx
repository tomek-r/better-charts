// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createFieldStore, useFieldSetterSelector, useStoreField } from '../src/shared/store/fieldStore';
import type { FieldStore } from '../src/shared/store/fieldStore';

/** The ticket fields the rig writes: two of them, so a key change writes to a different field. */
interface TicketFields {
  stopLoss: string;
  takeProfit: string;
  volume: string;
}

/** What the store holds before a case runs. */
const TICKET_FIELDS: TicketFields = { stopLoss: '1.1', takeProfit: '1.2', volume: '0.5' };

afterEach(cleanup);

function createTicketStore(): FieldStore<TicketFields> {
  return createFieldStore<TicketFields>({ ...TICKET_FIELDS });
}

test('useStoreField renders the field value and its setter writes the new value to the store', () => {
  const store = createTicketStore();
  const hook = renderHook(() => useStoreField(store, 'stopLoss'));

  const [value, setValue] = hook.result.current;
  expect(value).toBe('1.1');

  act(() => {
    setValue('1.05');
  });

  expect(store.getState().stopLoss).toBe('1.05');
  expect(hook.result.current[0]).toBe('1.05');
});

test('useStoreField hands out a setter for the field the new key names', () => {
  const store = createTicketStore();
  const initialProps: { key: keyof TicketFields } = { key: 'stopLoss' };
  const hook = renderHook(({ key }: { key: keyof TicketFields }) => useStoreField(store, key), { initialProps });
  const firstSetter = hook.result.current[1];

  hook.rerender({ key: 'takeProfit' });

  const [value, setValue] = hook.result.current;
  expect(value).toBe('1.2');
  expect(setValue).not.toBe(firstSetter);

  act(() => {
    setValue('1.25');
  });

  expect(store.getState()).toStrictEqual({ stopLoss: '1.1', takeProfit: '1.25', volume: '0.5' });
});

test('setField and the setters it generates apply an updater to the previous field value', () => {
  const store = createTicketStore();

  store.setField('stopLoss', (previous) => `${previous}0`);
  store.setters.setVolume((previous) => `${previous}0`);

  expect(store.getState()).toStrictEqual({ stopLoss: '1.10', takeProfit: '1.2', volume: '0.50' });
});

test('useFieldSetterSelector hands out the selection built from the store setters', () => {
  const store = createTicketStore();
  const hook = renderHook(() => useFieldSetterSelector(store, (setters) => setters.setTakeProfit));

  expect(hook.result.current).toBe(store.setters.setTakeProfit);

  act(() => {
    hook.result.current('1.3');
  });

  expect(store.getState().takeProfit).toBe('1.3');
});
