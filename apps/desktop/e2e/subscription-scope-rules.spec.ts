import { expect, test } from '@playwright/test';
import { SubscriptionScope } from '../src/shared/bridge/subscriptionScope';

function releaseInto(released: string[], name: string): () => void {
  return () => {
    released.push(name);
  };
}

test('add defers the cleanup until dispose runs', () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];

  scope.add(releaseInto(released, 'listener'));

  expect(released).toEqual([]);
  scope.dispose();
  expect(released).toEqual(['listener']);
});

test('add runs the cleanup immediately once the scope is disposed', () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];

  scope.dispose();
  scope.add(releaseInto(released, 'late-listener'));

  expect(released).toEqual(['late-listener']);
});

test('dispose runs each cleanup once even when called twice', () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];

  scope.add(releaseInto(released, 'first-listener'));
  scope.add(releaseInto(released, 'second-listener'));
  scope.dispose();
  scope.dispose();

  expect(released).toEqual(['first-listener', 'second-listener']);
});

test('register keeps resolved cleanups until the scope is disposed', async () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];

  await scope.register([
    Promise.resolve(releaseInto(released, 'first-listener')),
    Promise.resolve(releaseInto(released, 'second-listener')),
  ]);

  expect(released).toEqual([]);
  scope.dispose();
  expect(released).toEqual(['first-listener', 'second-listener']);
});

test('register rethrows a failed registration after releasing resolved cleanups', async () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];
  const failure = new Error('listen failed');

  const registration = scope.register([
    Promise.resolve(releaseInto(released, 'ready-listener')),
    Promise.reject(failure),
  ]);

  await expect(registration).rejects.toBe(failure);
  expect(released).toEqual(['ready-listener']);
});

test('register releases a registration that resolves after the failure', async () => {
  const scope = new SubscriptionScope();
  const released: string[] = [];
  const failure = new Error('slow listen failed');
  let complete!: (cleanup: () => void) => void;
  const pending = new Promise<() => void>((resolve) => {
    complete = resolve;
  });

  const registration = scope.register([pending, Promise.reject(failure)]);
  await expect(registration).rejects.toBe(failure);

  complete(releaseInto(released, 'late-listener'));
  await Promise.resolve(); // lets the registration's then-handler reach add()
  expect(released).toEqual(['late-listener']);
});
