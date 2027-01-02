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
import { DEFAULT_COMPANION_DOCK, setCompanionDock } from '../src/features/side-drawers/companionDock';
import { SIDE_DRAWERS } from '../src/features/side-drawers/sideDrawerCatalog';
import { SIDE_DRAWER_DEFAULT_WIDTH_PX, sideDrawerWidthKey } from '../src/features/side-drawers/sideDrawerWidth';
import { setPreferredSideDrawerWidth } from '../src/features/side-drawers/sideDrawerWidthStore';
import { MessageBoundary } from './helpers/messageBoundary';

/** The key the provider keeps the open drawers under. */
const STORED_OPEN_DRAWERS_KEY = 'better-charts.side-drawer-open.v1';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setPreferredSideDrawerWidth('trade', SIDE_DRAWER_DEFAULT_WIDTH_PX);
  setPreferredSideDrawerWidth('companion', SIDE_DRAWER_DEFAULT_WIDTH_PX);
  setCompanionDock(DEFAULT_COMPANION_DOCK);
  localStorage.clear();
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

/** Opens `drawer` and hands back its grip, ready to be resized. */
function openGrip(drawer: SideDrawerId = 'objectTree'): HTMLElement {
  renderDrawerEdge(drawer);
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
  return screen.getByRole('separator');
}

/** The width the open grip reports to assistive technology. */
function gripWidth(): string | null {
  return screen.getByRole('separator').getAttribute('aria-valuenow');
}

/** A pointer event carrying `clientX` and the primary button, the two things a resize drag reads. */
function pointerEvent(type: string, clientX: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
}

/**
 * The pointer capture jsdom ships throws for a pointer that is not active, so a drag stubs it out and
 * hands back the call that puts the real one back.
 */
function stubPointerCapture(): () => void {
  const realSet = Element.prototype.setPointerCapture;
  const realRelease = Element.prototype.releasePointerCapture;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  return () => {
    Element.prototype.setPointerCapture = realSet;
    Element.prototype.releasePointerCapture = realRelease;
  };
}

/** Presses `grip` at `from` and drags the pointer to `to`, the way a resize drag does. */
function dragGrip(grip: HTMLElement, from: number, to: number): void {
  const restorePointerCapture = stubPointerCapture();
  fireEvent(grip, pointerEvent('pointerdown', from));
  // The grip carries the move and the release up through the document, wherever the drag listens.
  fireEvent(grip, pointerEvent('pointermove', to));
  fireEvent(grip, pointerEvent('pointerup', to));
  restorePointerCapture();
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

test('the companion panel and its grip carry the dock the companion stands at', () => {
  setCompanionDock('chartLeft');

  const grip = openGrip();

  expect(screen.getByRole('complementary').getAttribute('data-dock')).toBe('chartLeft');
  expect(grip.getAttribute('data-dock')).toBe('chartLeft');
});

test('the trade place carries no dock on its panel or its grip', () => {
  const grip = openGrip('tradePanel');

  expect(screen.getByRole('complementary').getAttribute('data-dock')).toBeNull();
  expect(grip.getAttribute('data-dock')).toBeNull();
});

test('an open companion drawer starts with its title bar', () => {
  renderDrawerEdge('watchlist');
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));

  const drawer = screen.getByRole('complementary');
  expect(drawer.firstElementChild?.getAttribute('class')).toBe('companion-title-bar');
  expect(screen.queryByRole('heading', { name: 'Watchlist' })).not.toBeNull();
});

test('a closed companion drawer has no title bar', () => {
  renderDrawerEdge('watchlist');

  expect(screen.getByRole('complementary').firstElementChild?.textContent).toBe('watchlist');
  expect(document.querySelector('.companion-title-bar')).toBeNull();
});

test('an open trade panel carries no companion title bar', () => {
  renderDrawerEdge('tradePanel');
  fireEvent.click(screen.getByRole('button', { name: 'toggle' }));

  expect(screen.getByRole('complementary').firstElementChild?.textContent).toBe('tradePanel');
  expect(document.querySelector('.companion-title-bar')).toBeNull();
});

test('docked chartLeft the companion widens as its grip is dragged right', () => {
  setCompanionDock('chartLeft');

  dragGrip(openGrip(), 500, 540);

  expect(gripWidth()).toBe('380');
});

test('docked tradeLeft the companion widens as its grip is dragged left', () => {
  dragGrip(openGrip(), 500, 460);

  expect(gripWidth()).toBe('380');
});

test('docked chartLeft ArrowRight widens the companion and ArrowLeft narrows it back', () => {
  setCompanionDock('chartLeft');
  const grip = openGrip();

  fireEvent.keyDown(grip, { key: 'ArrowRight' });
  expect(gripWidth()).toBe('350');

  fireEvent.keyDown(grip, { key: 'ArrowLeft' });
  expect(gripWidth()).toBe('340');
});

test('docked tradeLeft ArrowLeft widens the companion and ArrowRight narrows it back', () => {
  const grip = openGrip();

  fireEvent.keyDown(grip, { key: 'ArrowLeft' });
  expect(gripWidth()).toBe('350');

  fireEvent.keyDown(grip, { key: 'ArrowRight' });
  expect(gripWidth()).toBe('340');
});

test('the trade panel widens leftwards by pointer while the companion stands chartLeft', () => {
  setCompanionDock('chartLeft');
  const grip = openGrip('tradePanel');

  dragGrip(grip, 500, 460);

  expect(gripWidth()).toBe('380');
});

test('the trade panel widens leftwards by ArrowLeft while the companion stands chartLeft', () => {
  setCompanionDock('chartLeft');
  const grip = openGrip('tradePanel');

  fireEvent.keyDown(grip, { key: 'ArrowLeft' });

  expect(gripWidth()).toBe('350');
});

test('the width a drag reaches is stored as the drag releases', () => {
  const grip = openGrip();
  const restorePointerCapture = stubPointerCapture();

  fireEvent(grip, pointerEvent('pointerdown', 500));
  fireEvent(grip, pointerEvent('pointermove', 460));
  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBeNull();

  fireEvent(grip, pointerEvent('pointerup', 460));
  restorePointerCapture();

  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBe('380');
});

test('the width an arrow key step reaches is stored at once', () => {
  const grip = openGrip();

  fireEvent.keyDown(grip, { key: 'ArrowLeft' });

  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBe('350');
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

test('the drawers a session left open are restored after a remount', () => {
  const first = renderHook(useDrawerState, { wrapper: SideDrawerProvider });
  act(() => first.result.current.toggleDrawer('tradePanel'));
  act(() => first.result.current.toggleDrawer('objectTree'));
  first.unmount();

  const second = renderHook(useDrawerState, { wrapper: SideDrawerProvider });

  expect(second.result.current.open).toStrictEqual({ tradePanel: true, objectTree: true });
});

/** Something a stored drawer list might hold that opens no drawer. */
const UNREADABLE_STORED_DRAWERS: readonly { readonly name: string; readonly stored: string }[] = [
  { name: 'stored text that is no drawer list', stored: '{"trade":"tradePanel"' },
  {
    name: 'a drawer stored in the other place',
    stored: JSON.stringify({ trade: 'watchlist', companion: 'tradePanel' }),
  },
  { name: 'a drawer id that is no drawer', stored: JSON.stringify({ trade: 'chart', companion: 7 }) },
];

for (const stored of UNREADABLE_STORED_DRAWERS) {
  test(`${stored.name} opens nothing`, () => {
    localStorage.setItem(STORED_OPEN_DRAWERS_KEY, stored.stored);

    const { result } = renderHook(useDrawerState, { wrapper: SideDrawerProvider });

    expect(result.current.open).toStrictEqual({ tradePanel: false, objectTree: false });
  });
}

/** Every drawer's open state, so a stored entry that opens the wrong drawer is noticed. */
function useAllDrawerOpen(): Readonly<Record<SideDrawerId, boolean>> {
  return {
    tradePanel: useSideDrawerOpen('tradePanel'),
    watchlist: useSideDrawerOpen('watchlist'),
    objectTree: useSideDrawerOpen('objectTree'),
  };
}

/** Stored drawer entries that must open no drawer at all, in either place. */
const STORED_ENTRIES_OPENING_NOTHING: readonly { readonly name: string; readonly stored: string }[] = [
  { name: 'a companion drawer standing in the trade place', stored: JSON.stringify({ trade: 'watchlist' }) },
  { name: 'a trade drawer standing in the companion place', stored: JSON.stringify({ companion: 'tradePanel' }) },
  { name: 'a drawer name no drawer carries', stored: JSON.stringify({ trade: 'chart', companion: 'chart' }) },
  { name: 'a stored null', stored: 'null' },
  { name: 'stored text that is no drawer entry', stored: '"tradePanel"' },
];

for (const stored of STORED_ENTRIES_OPENING_NOTHING) {
  test(`${stored.name} opens no drawer in either place`, () => {
    localStorage.setItem(STORED_OPEN_DRAWERS_KEY, stored.stored);

    const { result } = renderHook(useAllDrawerOpen, { wrapper: SideDrawerProvider });

    expect(result.current).toStrictEqual({ tradePanel: false, watchlist: false, objectTree: false });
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
