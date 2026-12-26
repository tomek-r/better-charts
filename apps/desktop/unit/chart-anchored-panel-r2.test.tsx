// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { ChartAnchoredPanel } from '../src/features/partial-close/ChartAnchoredPanel';

/** The four numbers the placement reads from a laid-out page: the frame's box and the panel's box. */
interface Layout {
  frameWidth: number;
  frameHeight: number;
  panelWidth: number;
  panelHeight: number;
}

/** An anchor in chart-frame pixels: the point the panel hangs from. */
interface Anchor {
  readonly x: number;
  readonly y: number;
}

/** A 400x300 frame around a 120x80 form: the left limit is 8, the right limit 272, the bottom limit 212. */
const ROOMY_FRAME: Layout = { frameWidth: 400, frameHeight: 300, panelWidth: 120, panelHeight: 80 };

/** The sizes a page reports when the panel has no layout box at all. */
const NO_SIZES: Layout = { frameWidth: 0, frameHeight: 0, panelWidth: 0, panelHeight: 0 };

interface PlacementCase {
  readonly name: string;
  readonly layout: Layout;
  readonly anchor: Anchor;
  readonly left: number;
  readonly top: number;
}

const PLACEMENT_CASES: readonly PlacementCase[] = [
  { name: 'inside the frame', layout: ROOMY_FRAME, anchor: { x: 50, y: 60 }, left: 50, top: 64 },
  { name: 'flush with the right limit', layout: ROOMY_FRAME, anchor: { x: 272, y: 60 }, left: 272, top: 64 },
  { name: 'past the right limit', layout: ROOMY_FRAME, anchor: { x: 273, y: 60 }, left: 272, top: 64 },
  { name: 'flush with the bottom limit', layout: ROOMY_FRAME, anchor: { x: 50, y: 208 }, left: 50, top: 212 },
  { name: 'past the bottom limit', layout: ROOMY_FRAME, anchor: { x: 50, y: 209 }, left: 50, top: 212 },
  { name: 'at the frame origin', layout: ROOMY_FRAME, anchor: { x: 0, y: 0 }, left: 8, top: 8 },
  { name: 'above and left of the frame', layout: ROOMY_FRAME, anchor: { x: -20, y: -30 }, left: 8, top: 8 },
  {
    name: 'in a frame smaller than the form',
    layout: { frameWidth: 100, frameHeight: 60, panelWidth: 120, panelHeight: 80 },
    anchor: { x: 20, y: 10 },
    left: 8,
    top: 8,
  },
];

const ORIGINAL_OFFSET_PARENT = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
const ORIGINAL_OFFSET_WIDTH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
const ORIGINAL_OFFSET_HEIGHT = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');

/** The sizes the fake page reports; a case changes them to simulate a form that grew. */
let sizes: Layout = NO_SIZES;
/** The frame the fake page reports as every element's offsetParent; null means no layout box. */
let fakeFrame: HTMLElement | null = null;

/** Puts a layout under the panel: jsdom reports no boxes, so the four reads the placement makes are faked. */
function installLayout(layout: Layout | null): void {
  sizes = layout ?? NO_SIZES;
  fakeFrame = null;
  if (layout !== null) {
    const frame = document.createElement('div');
    Object.defineProperty(frame, 'clientWidth', { configurable: true, get: () => sizes.frameWidth });
    Object.defineProperty(frame, 'clientHeight', { configurable: true, get: () => sizes.frameHeight });
    fakeFrame = frame;
  }
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => fakeFrame });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => sizes.panelWidth,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => sizes.panelHeight,
  });
}

/** Puts back the property the fake layout shadowed on the DOM prototype. */
function restoreProbe(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, name);
  } else {
    Object.defineProperty(HTMLElement.prototype, name, descriptor);
  }
}

/** The observers the panel created, so a case can fire a resize and see the disconnect on unmount. */
const observers: RecordingResizeObserver[] = [];

/** Records the placement callback the panel hands the observer, and the element it observes. */
class RecordingResizeObserver implements ResizeObserver {
  readonly targets: Element[] = [];
  readonly callback: ResizeObserverCallback;
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }

  observe(target: Element): void {
    this.targets.push(target);
  }

  unobserve(target: Element): void {
    const index = this.targets.indexOf(target);
    if (index >= 0) {
      this.targets.splice(index, 1);
    }
  }

  disconnect(): void {
    this.disconnected = true;
    this.targets.length = 0;
  }
}

/** The panel element the component rendered inside the container. */
function panelOf(container: HTMLElement): HTMLElement {
  const panel = container.querySelector<HTMLElement>('.chart-anchored-panel');
  if (panel === null) {
    throw new Error('the panel did not render');
  }
  return panel;
}

/** The observer the panel created for itself. */
function observerOf(panel: HTMLElement): RecordingResizeObserver {
  const observer = observers.find((candidate) => candidate.targets.includes(panel));
  if (observer === undefined) {
    throw new Error('the panel is not observed');
  }
  return observer;
}

interface MountedPanel {
  readonly panel: HTMLElement;
  readonly onDismiss: Mock<() => void>;
  /** Re-anchors the panel, so a case can watch the layout effect place it again. */
  anchorAt(anchor: Anchor): void;
  /** Fires the panel's observer, the way the browser does after the form grows. */
  resize(): void;
  unmount(): void;
}

/** Mounts one panel on the given layout and anchor, with a fresh dismiss spy. */
function mountPanel(layout: Layout | null, anchor: Anchor): MountedPanel {
  installLayout(layout);
  const onDismiss = vi.fn<() => void>();
  const view = (point: Anchor) => (
    <ChartAnchoredPanel x={point.x} y={point.y} onDismiss={onDismiss}>
      <span>Ticket form</span>
    </ChartAnchoredPanel>
  );
  const rendered = render(view(anchor));
  const panel = panelOf(rendered.container);
  return {
    panel,
    onDismiss,
    anchorAt: (next) => rendered.rerender(view(next)),
    resize: () => {
      const observer = observerOf(panel);
      act(() => {
        observer.callback([], observer);
      });
    },
    unmount: () => rendered.unmount(),
  };
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('ResizeObserver', RecordingResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restoreProbe('offsetParent', ORIGINAL_OFFSET_PARENT);
  restoreProbe('offsetWidth', ORIGINAL_OFFSET_WIDTH);
  restoreProbe('offsetHeight', ORIGINAL_OFFSET_HEIGHT);
});

for (const entry of PLACEMENT_CASES) {
  test(`the panel is placed for an anchor ${entry.name}`, () => {
    const { panel } = mountPanel(entry.layout, entry.anchor);

    expect(panel.style.left).toBe(`${entry.left}px`);
    expect(panel.style.top).toBe(`${entry.top}px`);
  });
}

test('a panel with no frame keeps its anchor origin and observes nothing', () => {
  const { panel } = mountPanel(null, { x: 50, y: 60 });

  expect(panel.style.left).toBe('50px');
  expect(panel.style.top).toBe('64px');
  expect(observers).toEqual([]);
});

test('a form that grows is placed again inside the frame', () => {
  const layout: Layout = { ...ROOMY_FRAME };
  const mounted = mountPanel(layout, { x: 50, y: 60 });
  expect(mounted.panel.style.left).toBe('50px');

  layout.panelWidth = 350;
  mounted.resize();

  expect(mounted.panel.style.left).toBe('42px');
  expect(mounted.panel.style.top).toBe('64px');
});

test('a new anchor places the panel again', () => {
  const mounted = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });
  expect(mounted.panel.style.left).toBe('50px');

  mounted.anchorAt({ x: 320, y: 60 });

  expect(mounted.panel.style.left).toBe('272px');
  expect(mounted.panel.style.top).toBe('64px');
});

test('the panel observes itself, so a form that grows inside it is noticed', () => {
  const { panel } = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  expect(observerOf(panel).targets).toEqual([panel]);
});

test('unmounting the panel disconnects its observer', () => {
  const mounted = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });
  const observer = observerOf(mounted.panel);

  mounted.unmount();

  expect(observer.disconnected).toBe(true);
  expect(observer.targets).toEqual([]);
});

test('Escape dismisses the panel', () => {
  const { onDismiss } = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  fireEvent.keyDown(document, { key: 'Escape' });

  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('another key does not dismiss the panel', () => {
  const { onDismiss } = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  fireEvent.keyDown(document, { key: 'Enter' });

  expect(onDismiss).not.toHaveBeenCalled();
});

test('an unmounted panel no longer listens for Escape', () => {
  const mounted = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  mounted.unmount();
  fireEvent.keyDown(document, { key: 'Escape' });

  expect(mounted.onDismiss).not.toHaveBeenCalled();
});

test('a press outside the panel dismisses it', () => {
  const { onDismiss } = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  fireEvent.pointerDown(document.body);

  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('a press inside the panel does not dismiss it', () => {
  const { onDismiss } = mountPanel(ROOMY_FRAME, { x: 50, y: 60 });

  fireEvent.pointerDown(screen.getByText('Ticket form'));

  expect(onDismiss).not.toHaveBeenCalled();
});
