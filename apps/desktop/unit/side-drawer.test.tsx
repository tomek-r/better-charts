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
import { SIDE_DRAWERS } from '../src/features/side-drawers/sideDrawerCatalog';
import { MessageBoundary } from './helpers/messageBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// SideDrawer.tsx

/** A drawer with the button that toggles it, so a case drives it as a user does. */
function DrawerEdge({ drawer }: { readonly drawer: SideDrawerId }) {
  const { toggleDrawer } = useSideDrawerActions();
  return (
    <>
      <SideDrawer drawer={drawer} className="chart-card" label={SIDE_DRAWERS[drawer].label}>
        <p>{drawer}</p>
      </SideDrawer>
      <button type="button" onClick={() => toggleDrawer(drawer)}>
        toggle
      </button>
    </>
  );
}

function renderDrawerEdge(drawer: SideDrawerId = 'tradePanel'): void {
  render(
    <SideDrawerProvider>
      <DrawerEdge drawer={drawer} />
    </SideDrawerProvider>,
  );
}

test('a closed side drawer keeps its base class, its children and shows no edge grip', () => {
  renderDrawerEdge();

  const drawer = screen.getByRole('complementary');
  expect(drawer.getAttribute('class')).toBe('side-drawer chart-card');
  expect(drawer.getAttribute('aria-label')).toBe('Trade panel');
  expect(drawer.textContent).toBe('tradePanel');
  expect(screen.queryByRole('separator')).toBeNull();
});

test('an open trade panel adds the open class and shows its grip named for the trade panel', () => {
  renderDrawerEdge();
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));

  expect(screen.getByRole('complementary').getAttribute('class')).toBe('side-drawer chart-card open');
  const grip = screen.getByRole('separator');
  expect(grip.getAttribute('aria-label')).toBe('Resize trade panel');
  expect(grip.getAttribute('aria-valuemin')).toBe('340');
  expect(grip.getAttribute('aria-valuenow')).toBe('340');
});

test('an open object tree names its own grip for the object tree', () => {
  renderDrawerEdge('objectTree');
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));

  const grip = screen.getByRole('separator');
  expect(grip.getAttribute('aria-label')).toBe('Resize object tree');
  expect(grip.getAttribute('aria-valuemin')).toBe('340');
  expect(grip.getAttribute('aria-valuenow')).toBe('340');
});

// sideDrawerCatalog.ts

test('each drawer stands in a place of its own', () => {
  expect(SIDE_DRAWERS.tradePanel.place).toBe('trade');
  expect(SIDE_DRAWERS.objectTree.place).toBe('companion');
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
  { name: 'both places start with no drawer open inside the provider', steps: [], open: [false, false] },
  {
    name: 'a first toggle of the trade panel opens it and leaves the object tree closed',
    steps: [{ action: 'toggle', drawer: 'tradePanel' }],
    open: [true, false],
  },
  {
    name: 'a second toggle of the trade panel closes only that place',
    steps: [
      { action: 'toggle', drawer: 'tradePanel' },
      { action: 'toggle', drawer: 'tradePanel' },
    ],
    open: [false, false],
  },
  {
    name: 'toggling the object tree while the trade panel is open opens it in its own place',
    steps: [
      { action: 'toggle', drawer: 'tradePanel' },
      { action: 'toggle', drawer: 'objectTree' },
    ],
    open: [true, true],
  },
  {
    name: 'closing the object tree leaves the trade panel open',
    steps: [
      { action: 'toggle', drawer: 'tradePanel' },
      { action: 'toggle', drawer: 'objectTree' },
      { action: 'toggle', drawer: 'objectTree' },
    ],
    open: [true, false],
  },
  {
    name: 'the open action opens the trade panel and leaves the object tree closed',
    steps: [{ action: 'open', drawer: 'tradePanel' }],
    open: [true, false],
  },
  {
    name: 'the open action on the object tree keeps the trade panel open beside it',
    steps: [
      { action: 'open', drawer: 'tradePanel' },
      { action: 'open', drawer: 'objectTree' },
    ],
    open: [true, true],
  },
  {
    name: 'opening a drawer that already stands open leaves that place holding its one drawer',
    steps: [
      { action: 'open', drawer: 'objectTree' },
      { action: 'open', drawer: 'objectTree' },
    ],
    open: [false, true],
  },
];

for (const scenario of DRAWER_SCENARIOS) {
  test(scenario.name, () => {
    expect(drawersAfter(scenario.steps)).toStrictEqual(scenario.open);
  });
}

/** Sends one toggle, so a consumer's render count observes a store change it does not subscribe to. */
function DrawerToggle({ drawer }: { readonly drawer: SideDrawerId }) {
  const { toggleDrawer } = useSideDrawerActions();
  return (
    <button type="button" onClick={() => toggleDrawer(drawer)}>
      {`toggle ${drawer}`}
    </button>
  );
}

/** Reports every render to `onRender` while reading one drawer's open state. */
function DrawerConsumer({
  drawer,
  onRender,
}: {
  readonly drawer: SideDrawerId;
  readonly onRender: (drawer: SideDrawerId) => void;
}) {
  const open = useSideDrawerOpen(drawer);
  onRender(drawer);
  return <output data-testid={drawer}>{String(open)}</output>;
}

/** The drawers this case mounts, which are the only keys its render counts carry. */
type MountedDrawerId = Extract<SideDrawerId, 'tradePanel' | 'objectTree'>;

test('a drawer consumer renders again only when its own drawer changes', () => {
  const renders: Record<MountedDrawerId, number> = { tradePanel: 0, objectTree: 0 };
  const countRender = (drawer: SideDrawerId): void => {
    if (drawer === 'tradePanel' || drawer === 'objectTree') {
      renders[drawer] += 1;
    }
  };
  render(
    <SideDrawerProvider>
      <DrawerConsumer drawer="tradePanel" onRender={countRender} />
      <DrawerConsumer drawer="objectTree" onRender={countRender} />
      <DrawerToggle drawer="objectTree" />
    </SideDrawerProvider>,
  );
  expect(renders).toStrictEqual({ tradePanel: 1, objectTree: 1 });

  fireEvent.click(screen.getByRole('button', { name: 'toggle objectTree' }));

  expect(screen.getByTestId('objectTree').textContent).toBe('true');
  expect(renders).toStrictEqual({ tradePanel: 1, objectTree: 2 });
});

/** Renders the message of the error a drawer hook throws, the way a panel boundary would show it. */
function ProviderBoundary({ children }: { readonly children: ReactNode }) {
  return <MessageBoundary role="alert">{children}</MessageBoundary>;
}

test('a drawer hook used outside the provider names the provider it needs', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  renderHook(useDrawerState, { wrapper: ProviderBoundary });

  expect(screen.getByRole('alert').textContent).toBe('Side drawer hooks must be used within SideDrawerProvider.');
});
