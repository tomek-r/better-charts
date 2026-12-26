import { expect, test } from '@playwright/test';

import type { PayloadEvent } from '../src/features/bridge/bridgeEventTypes';
import { createHeldEvents } from '../src/features/bridge/heldEvents';

function createHarness() {
  const handled: number[] = [];
  const heldEvents = createHeldEvents();
  const holdHandle = heldEvents.hold((event: PayloadEvent<number>): void => {
    handled.push(event.payload);
  });
  return { handled, heldEvents, holdHandle };
}

test('createHeldEvents returns a hold factory and a release function', () => {
  const heldEvents = createHeldEvents();

  expect(typeof heldEvents.hold).toBe('function');
  expect(typeof heldEvents.release).toBe('function');
});

test('hold before release returns a wrapper that holds the event instead of handling it', () => {
  const { handled, holdHandle } = createHarness();

  expect(typeof holdHandle).toBe('function');
  holdHandle({ payload: 1 });

  expect(handled).toEqual([]);
});

test('release handles every held event in arrival order', () => {
  const { handled, heldEvents, holdHandle } = createHarness();

  holdHandle({ payload: 1 });
  holdHandle({ payload: 2 });
  holdHandle({ payload: 3 });
  expect(handled).toEqual([]);

  heldEvents.release();

  expect(handled).toEqual([1, 2, 3]);
});

test('release leaves events that arrive later handled at once', () => {
  const { handled, heldEvents, holdHandle } = createHarness();

  holdHandle({ payload: 1 });
  heldEvents.release();
  holdHandle({ payload: 2 });

  expect(handled).toEqual([1, 2]);
});

test('release with nothing held handles nothing and still lets later events through', () => {
  const { handled, heldEvents, holdHandle } = createHarness();

  heldEvents.release();
  holdHandle({ payload: 1 });

  expect(handled).toEqual([1]);
});
