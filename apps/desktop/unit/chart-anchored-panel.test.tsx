// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ChartAnchoredPanel } from '../src/features/partial-close/ChartAnchoredPanel';

/** A width and height the panel reads off the simulated page. */
interface Size {
  readonly width: number;
  readonly height: number;
}

/** A point of the chart frame the panel hangs from. */
interface Anchor {
  readonly x: number;
  readonly y: number;
}

/** The inline origin the panel's style carries: where its top-left corner lands. */
interface Origin {
  readonly left: number;
  readonly top: number;
}

/** The chart frame the panel hangs inside, and the panel box its placement keeps inside that frame. */
const FRAME: Size = { width: 500, height: 400 };
const PANEL: Size = { width: 100, height: 60 };

/** The anchor the cases start at: inside the frame, clear of every edge. */
const ANCHOR: Anchor = { x: 100, y: 50 };

/** One anchor to mount the panel at, with the origin the placement rule gives it inside FRAME. */
interface PlacementCase {
  readonly description: string;
  readonly anchor: Anchor;
  readonly origin: Origin;
}

// Hand-computed from the placement rule: left = max(8, min(x, 500 - 100 - 8 = 392)),
// top = max(8, min(y + 4, 400 - 60 - 8 = 332)).
const PLACEMENTS: readonly PlacementCase[] = [
  { description: 'inside the frame', anchor: ANCHOR, origin: { left: 100, top: 54 } },
  { description: 'past the right edge', anchor: { x: 393, y: 50 }, origin: { left: 392, top: 54 } },
  { description: 'exactly on the right limit', anchor: { x: 392, y: 50 }, origin: { left: 392, top: 54 } },
  { description: 'a pixel short of the left margin', anchor: { x: 7, y: 50 }, origin: { left: 8, top: 54 } },
  { description: 'exactly on the left margin', anchor: { x: 8, y: 50 }, origin: { left: 8, top: 54 } },
  { description: 'past the bottom edge', anchor: { x: 100, y: 329 }, origin: { left: 100, top: 332 } },
  { description: 'exactly on the bottom limit', anchor: { x: 100, y: 328 }, origin: { left: 100, top: 332 } },
  { description: 'a pixel short of the top margin', anchor: { x: 100, y: 3 }, origin: { left: 100, top: 8 } },
  { description: 'exactly on the top margin', anchor: { x: 100, y: 4 }, origin: { left: 100, top: 8 } },
];

/** One move of the shipped anchor, which changes one coordinate and leaves the other where it was. */
interface MoveCase {
  readonly description: string;
  readonly moved: Anchor;
  readonly origin: Origin;
}

// Each move keeps one coordinate of the placed origin, so a panel that held on to its origin because
// either coordinate matched would stay put and fail here.
const MOVES: readonly MoveCase[] = [
  { description: 'along x', moved: { x: 120, y: 50 }, origin: { left: 120, top: 54 } },
  { description: 'along y', moved: { x: 100, y: 60 }, origin: { left: 100, top: 64 } },
];

/** The geometry the panel reads off the DOM; jsdom lays nothing out, so each test states it here. */
interface PageGeometry {
  /** The frame the panel hangs from, which its offsetParent answers; null while it hangs from none. */
  frame: HTMLElement | null;
  panelWidth: number;
  panelHeight: number;
  frameWidth: number;
  frameHeight: number;
}

/** Every geometric read the panel makes of the DOM, answered from the page geometry of the test. */
type GeometryRead = 'offsetParent' | 'offsetWidth' | 'offsetHeight' | 'clientWidth' | 'clientHeight';

const GEOMETRY_READS: readonly GeometryRead[] = [
  'offsetParent',
  'offsetWidth',
  'offsetHeight',
  'clientWidth',
  'clientHeight',
];

const NO_GEOMETRY: PageGeometry = {
  frame: null,
  panelWidth: 0,
  panelHeight: 0,
  frameWidth: 0,
  frameHeight: 0,
};

let page: PageGeometry = NO_GEOMETRY;

const GEOMETRY_READERS: Record<GeometryRead, () => unknown> = {
  offsetParent: () => page.frame,
  offsetWidth: () => page.panelWidth,
  offsetHeight: () => page.panelHeight,
  clientWidth: () => page.frameWidth,
  clientHeight: () => page.frameHeight,
};

/** The descriptors the geometry reads replaced, so each test gives HTMLElement back as it found it. */
const savedReaders = new Map<GeometryRead, PropertyDescriptor | undefined>();

/** Answers the panel's DOM geometry reads from the page geometry, the way a laid-out page would. */
function installReaders(): void {
  for (const property of GEOMETRY_READS) {
    savedReaders.set(property, Object.getOwnPropertyDescriptor(HTMLElement.prototype, property));
    const reader = GEOMETRY_READERS[property];
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: reader });
  }
}

function restoreReaders(): void {
  for (const property of GEOMETRY_READS) {
    const saved = savedReaders.get(property);
    if (saved === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, property);
    } else {
      Object.defineProperty(HTMLElement.prototype, property, saved);
    }
  }
  savedReaders.clear();
}

/** Stands in for the browser's ResizeObserver, which jsdom lacks: records its watch and relays resizes. */
class FakeResizeObserver implements ResizeObserver {
  /** Every observer the panel created, in creation order, so a test can find and relay them. */
  static readonly created: FakeResizeObserver[] = [];

  private readonly callback: ResizeObserverCallback;
  targets: Element[] = [];
  disconnects = 0;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.created.push(this);
  }

  observe(target: Element): void {
    this.targets.push(target);
  }

  unobserve(target: Element): void {
    this.targets = this.targets.filter((watched) => watched !== target);
  }

  disconnect(): void {
    this.disconnects += 1;
    this.targets = [];
  }

  /** Relays one resize to the panel, the way the browser does while the target is still watched. */
  relay(): void {
    if (this.targets.length > 0) {
      this.callback([], this);
    }
  }
}

/** The one ResizeObserver the panel was expected to create. */
function observerOf(): FakeResizeObserver {
  const [observer, ...extra] = FakeResizeObserver.created;
  if (observer === undefined || extra.length > 0) {
    throw new Error(`the panel created ${FakeResizeObserver.created.length} ResizeObservers`);
  }
  return observer;
}

/** Relays a resize to every observer still watching a target, the way the browser does. */
function resized(): void {
  for (const observer of FakeResizeObserver.created) {
    observer.relay();
  }
}

/** Gives the page that chart frame and that panel box, so the panel places itself inside the frame. */
function layOut(frameBox: Size, panelBox: Size): void {
  page.frame = document.createElement('div');
  page.frameWidth = frameBox.width;
  page.frameHeight = frameBox.height;
  page.panelWidth = panelBox.width;
  page.panelHeight = panelBox.height;
}

/** How many commits the profiled panel took, so a test sees a re-render that changed nothing. */
interface CommitCounter {
  count: number;
}

/** One mounted panel: the element it drew, its commits, and the way a test moves or unmounts it. */
interface MountedPanel {
  readonly panel: HTMLElement;
  readonly commits: CommitCounter;
  /** Re-renders the panel at another anchor, with the same children and dismiss callback. */
  moveTo(anchor: Anchor): void;
  unmount(): void;
}

/** Mounts the panel at an anchor inside a Profiler, so a test can count the commits it takes. */
function mountPanel(anchor: Anchor, onDismiss: () => void): MountedPanel {
  const commits: CommitCounter = { count: 0 };
  const countCommit = (): void => {
    commits.count += 1;
  };
  const child = <span>Stop loss</span>;
  const view = (at: Anchor) => (
    <Profiler id="chart-anchored-panel" onRender={countCommit}>
      <ChartAnchoredPanel x={at.x} y={at.y} onDismiss={onDismiss}>
        {child}
      </ChartAnchoredPanel>
    </Profiler>
  );
  const rendered = render(view(anchor));
  const panel = rendered.container.querySelector<HTMLElement>('.chart-anchored-panel');
  if (panel === null) {
    throw new Error('the panel rendered no element');
  }
  return {
    panel,
    commits,
    moveTo: (next) => rendered.rerender(view(next)),
    unmount: () => rendered.unmount(),
  };
}

/** Asserts the inline origin the panel's style carries. */
function expectOrigin(panel: HTMLElement, origin: Origin): void {
  expect(panel.style.left, 'left').toBe(`${origin.left}px`);
  expect(panel.style.top, 'top').toBe(`${origin.top}px`);
}

beforeEach(() => {
  page = { ...NO_GEOMETRY };
  FakeResizeObserver.created.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  installReaders();
});

afterEach(() => {
  cleanup();
  restoreReaders();
  vi.unstubAllGlobals();
});

test('the panel renders its children inside the chart-anchored panel element', () => {
  const { panel } = mountPanel(ANCHOR, vi.fn());

  expect(panel.className).toBe('chart-anchored-panel');
  expect(screen.getByText('Stop loss').parentElement).toBe(panel);
});

test('a panel with no frame keeps the anchor and its gap, and observes nothing', () => {
  const { panel } = mountPanel(ANCHOR, vi.fn());

  expectOrigin(panel, { left: 100, top: 54 });
  expect(FakeResizeObserver.created).toHaveLength(0);
});

for (const placement of PLACEMENTS) {
  test(`the panel is placed inside the frame when anchored ${placement.description}`, () => {
    layOut(FRAME, PANEL);
    const { panel } = mountPanel(placement.anchor, vi.fn());

    expectOrigin(panel, placement.origin);
  });
}

test('a resize places the panel again against the frame', () => {
  layOut(FRAME, PANEL);
  const { panel } = mountPanel(ANCHOR, vi.fn());

  page.panelWidth = 420;
  act(() => resized());

  expectOrigin(panel, { left: 72, top: 54 });
});

test('a resize that leaves the panel where it is commits nothing, one that moves it commits', () => {
  layOut(FRAME, PANEL);
  const { panel, commits } = mountPanel(ANCHOR, vi.fn());
  const mountedCommits = commits.count;

  act(() => resized());
  expect(commits.count, 'an unchanged resize commits nothing').toBe(mountedCommits);

  page.panelWidth = 420;
  act(() => resized());
  // A resize that moves the panel takes two commits, where the one above takes none: the panel's bail-out
  // is what keeps a resize that leaves it where it is out of React.
  expect(commits.count, 'a moved panel commits').toBe(mountedCommits + 2);
  expectOrigin(panel, { left: 72, top: 54 });
});

for (const move of MOVES) {
  test(`moving the anchor ${move.description} re-places the panel`, () => {
    layOut(FRAME, PANEL);
    const { panel, moveTo } = mountPanel(ANCHOR, vi.fn());

    moveTo(move.moved);

    expectOrigin(panel, move.origin);
  });
}

test('unmounting the panel disconnects the observer that watched it', () => {
  layOut(FRAME, PANEL);
  const { panel, unmount } = mountPanel(ANCHOR, vi.fn());
  const observer = observerOf();

  expect(observer.targets).toEqual([panel]);
  unmount();
  expect(observer.disconnects).toBe(1);
});

test('Escape dismisses the panel', () => {
  const onDismiss = vi.fn();
  mountPanel(ANCHOR, onDismiss);

  fireEvent.keyDown(document, { key: 'Escape' });

  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('a press outside the panel dismisses it, and a press inside does not', () => {
  const onDismiss = vi.fn();
  const { panel } = mountPanel(ANCHOR, onDismiss);

  fireEvent.pointerDown(panel);
  expect(onDismiss).not.toHaveBeenCalled();

  fireEvent.pointerDown(document.body);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
