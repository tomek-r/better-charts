// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  SymbolSearchProvider,
  useSymbolSearchControls,
  useSymbolSearchOpen,
  useSymbolSearchTarget,
  type SymbolReceiver,
  type SymbolSearchControls,
  type SymbolSearchTarget,
} from '../src/features/symbol-search/SymbolSearchProvider';

afterEach(cleanup);

/** What a symbol-search view reads: the open flag, where its pick goes and the header controls. */
interface SearchRig {
  readonly open: boolean;
  readonly target: SymbolSearchTarget;
  readonly controls: SymbolSearchControls;
}

/** One view's three reads, taken together so a case sees the answer of one committed render. */
function useSearchRig(): SearchRig {
  return {
    open: useSymbolSearchOpen(),
    target: useSymbolSearchTarget(),
    controls: useSymbolSearchControls(),
  };
}

/** Mounts the symbol-search hooks under a fresh provider; `current()` reads the render that committed last. */
function renderSearchRig(): { current(): SearchRig } {
  const hook = renderHook(useSearchRig, { wrapper: SymbolSearchProvider });
  return { current: () => hook.result.current };
}

/** Renders the rig with the search already open over `target`. */
function openSearchOver(target: SymbolSearchTarget): { current(): SearchRig } {
  const rig = renderSearchRig();
  act(() => {
    rig.current().controls.openSearch(target);
  });
  return rig;
}

test('the provider shows the children it wraps', () => {
  render(
    <SymbolSearchProvider>
      <p>symbol search panel</p>
    </SymbolSearchProvider>,
  );

  expect(screen.getByText('symbol search panel').textContent).toBe('symbol search panel');
});

test('a fresh provider starts with the search closed over the active chart', () => {
  const rig = renderSearchRig();

  expect(rig.current().open).toBe(false);
  expect(rig.current().target).toBe('activeChart');
});

test('opening the search shows it over the target the header asked for', () => {
  const rig = openSearchOver('newTab');

  expect(rig.current().open).toBe(true);
  expect(rig.current().target).toBe('newTab');
});

test('opening again while the search is open keeps the target it already has', () => {
  const rig = openSearchOver('activeChart');
  act(() => {
    rig.current().controls.openSearch('newTab');
  });

  expect(rig.current().target).toBe('activeChart');
});

test('a receiver target stays the target of its open search', () => {
  const receiver: SymbolReceiver = { accountKey: '50123456@Broker-Demo', addSymbol: () => undefined };
  const rig = openSearchOver(receiver);
  act(() => {
    rig.current().controls.openSearch('newTab');
  });

  expect(rig.current().open).toBe(true);
  expect(rig.current().target).toBe(receiver);
});

test('closing the search takes it off the screen', () => {
  const rig = openSearchOver('newTab');
  act(() => {
    rig.current().controls.closeSearch();
  });

  expect(rig.current().open).toBe(false);
});

interface ProviderHookCase {
  /** The hook the case calls. */
  readonly hook: string;
  /** The call itself, run with no provider above it. */
  readonly read: () => unknown;
  /** The message the hook refuses with. */
  readonly message: string;
}

/** Every hook of the module that needs a provider, with the message it refuses to run without one. */
const PROVIDER_HOOKS: readonly ProviderHookCase[] = [
  {
    hook: 'useSymbolSearchControls',
    read: useSymbolSearchControls,
    message: 'useSymbolSearchControls must be used inside SymbolSearchProvider.',
  },
  {
    hook: 'useSymbolSearchOpen',
    read: useSymbolSearchOpen,
    message: 'useSymbolSearchOpen must be used inside SymbolSearchProvider.',
  },
  {
    hook: 'useSymbolSearchTarget',
    read: useSymbolSearchTarget,
    message: 'useSymbolSearchTarget must be used inside SymbolSearchProvider.',
  },
];

/** Mounts a probe whose body runs `read` with no provider above it, and returns the error the hook threw. */
function errorWithoutProvider(read: () => unknown): unknown {
  const caught: { error?: unknown } = {};
  function OutsideProviderProbe(): null {
    try {
      read();
    } catch (error) {
      caught.error = error;
    }
    return null;
  }
  render(<OutsideProviderProbe />);
  return caught.error;
}

for (const providerHook of PROVIDER_HOOKS) {
  test(`${providerHook.hook} refuses to run outside a SymbolSearchProvider`, () => {
    expect(String(errorWithoutProvider(providerHook.read))).toBe(`Error: ${providerHook.message}`);
  });
}
