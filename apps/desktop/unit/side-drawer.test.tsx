// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { SideDrawer } from '../src/features/side-drawers/SideDrawer';
import {
  SideDrawerProvider,
  useSideDrawerActions,
  useSideDrawerOpen,
  type SideDrawerId,
} from '../src/features/side-drawers/SideDrawerProvider';
import { MessageBoundary } from './helpers/messageBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// SideDrawer.tsx

/** A drawer of the strip beside the button that toggles it, so a case drives it as a user does. */
function DrawerEdge({ drawer }: { drawer: SideDrawerId }) {
  const { toggleDrawer } = useSideDrawerActions();
  return (
    <>
      <SideDrawer drawer={drawer} className="chart-card" label="Trade panel">
        <p>ticket</p>
      </SideDrawer>
      <button type="button" onClick={() => toggleDrawer(drawer)}>
        toggle
      </button>
    </>
  );
}

function renderDrawerEdge(): void {
  render(
    <SideDrawerProvider>
      <DrawerEdge drawer="tradePanel" />
    </SideDrawerProvider>,
  );
}

test('a closed side drawer keeps its base class, its children and shows no edge grip', () => {
  renderDrawerEdge();

  const drawer = screen.getByRole('complementary');
  expect(drawer.getAttribute('class')).toBe('side-drawer chart-card');
  expect(drawer.getAttribute('aria-label')).toBe('Trade panel');
  expect(drawer.textContent).toBe('ticket');
  expect(screen.queryByRole('separator')).toBeNull();
});

test('an open side drawer adds the open class and shows its edge grip beside it', () => {
  renderDrawerEdge();
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));

  expect(screen.getByRole('complementary').getAttribute('class')).toBe('side-drawer chart-card open');
  const grip = screen.getByRole('separator');
  expect(grip.getAttribute('aria-label')).toBe('Resize side panel');
  expect(grip.getAttribute('aria-valuemin')).toBe('340');
  expect(grip.getAttribute('aria-valuenow')).toBe('340');
});

// SideDrawerProvider.tsx

/** What the drawer hooks report: both drawers' open state and the strip's dispatch actions. */
interface DrawerHookValue {
  readonly open: { readonly tradePanel: boolean; readonly objectTree: boolean };
  readonly toggleDrawer: (drawer: SideDrawerId) => void;
  readonly openDrawer: (drawer: SideDrawerId) => void;
}

function useDrawerState(): DrawerHookValue {
  const open = { tradePanel: useSideDrawerOpen('tradePanel'), objectTree: useSideDrawerOpen('objectTree') };
  return { open, ...useSideDrawerActions() };
}

/** One dispatch the strip or the header sends to the provider. */
interface DrawerStep {
  readonly action: 'toggle' | 'open';
  readonly drawer: SideDrawerId;
}

function executeStep(actions: DrawerHookValue, step: DrawerStep): void {
  if (step.action === 'toggle') {
    actions.toggleDrawer(step.drawer);
    return;
  }
  actions.openDrawer(step.drawer);
}

/** Runs `steps` on a fresh provider and reads both drawers' open state afterwards. */
function drawersAfter(steps: readonly DrawerStep[]): readonly [boolean, boolean] {
  const { result } = renderHook(useDrawerState, { wrapper: SideDrawerProvider });
  for (const step of steps) {
    act(() => executeStep(result.current, step));
  }
  return [result.current.open.tradePanel, result.current.open.objectTree];
}

const DRAWER_SCENARIOS: readonly {
  readonly name: string;
  readonly steps: readonly DrawerStep[];
  readonly open: readonly [boolean, boolean];
}[] = [
  { name: 'both drawers start closed inside the provider', steps: [], open: [false, false] },
  {
    name: 'a first toggle of the trade panel opens it and leaves the object tree closed',
    steps: [{ action: 'toggle', drawer: 'tradePanel' }],
    open: [true, false],
  },
  {
    name: 'a second toggle of the trade panel closes it again',
    steps: [
      { action: 'toggle', drawer: 'tradePanel' },
      { action: 'toggle', drawer: 'tradePanel' },
    ],
    open: [false, false],
  },
  {
    name: 'toggling the object tree while the trade panel is open switches drawers',
    steps: [
      { action: 'toggle', drawer: 'tradePanel' },
      { action: 'toggle', drawer: 'objectTree' },
    ],
    open: [false, true],
  },
  {
    name: 'the open action opens the trade panel and leaves the object tree closed',
    steps: [{ action: 'open', drawer: 'tradePanel' }],
    open: [true, false],
  },
];

for (const scenario of DRAWER_SCENARIOS) {
  test(scenario.name, () => {
    expect(drawersAfter(scenario.steps)).toStrictEqual(scenario.open);
  });
}

/** Renders the message of the error a drawer hook throws, the way a panel boundary would show it. */
function ProviderBoundary({ children }: { readonly children: ReactNode }) {
  return <MessageBoundary role="alert">{children}</MessageBoundary>;
}

test('a drawer hook used outside the provider names the provider it needs', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  renderHook(useDrawerState, { wrapper: ProviderBoundary });

  expect(screen.getByRole('alert').textContent).toBe('Side drawer hooks must be used within SideDrawerProvider.');
});
