import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Stands in for @playwright/test when Vitest runs the specs for mutation testing. Only tests without fixtures run:
// a body that takes a fixture such as `page` needs a browser, so it is reported as skipped.

type TestBody = (...fixtures: unknown[]) => unknown;

function needsBrowser(body: TestBody): boolean {
  return body.length > 0;
}

function defineTest(title: string, ...rest: unknown[]): void {
  const body = rest.at(-1) as TestBody;
  if (needsBrowser(body)) {
    it.skip(title);
    return;
  }
  it(title, async () => {
    await body();
  });
}

function browserlessHook(register: (body: () => Promise<void>) => void) {
  return (body: TestBody): void => {
    if (needsBrowser(body)) {
      return;
    }
    register(async () => {
      await body();
    });
  };
}

function skipTest(...args: unknown[]): void {
  if (typeof args[0] === 'string') {
    it.skip(args[0]);
  }
}

const describeGroup = Object.assign((title: string, body: () => void) => describe(title, body), {
  configure: () => undefined,
  serial: describe,
});

export { expect };
export const devices: Record<string, object> = {};
export const test = Object.assign(defineTest, {
  describe: describeGroup,
  beforeEach: browserlessHook(beforeEach),
  afterEach: browserlessHook(afterEach),
  beforeAll: browserlessHook(beforeAll),
  afterAll: browserlessHook(afterAll),
  skip: skipTest,
  use: () => undefined,
  setTimeout: () => undefined,
  slow: () => undefined,
  step: async (_title: string, body: () => unknown) => body(),
});
