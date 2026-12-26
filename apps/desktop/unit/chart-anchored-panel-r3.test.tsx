// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { ChartAnchoredPanel } from '../src/features/partial-close/ChartAnchoredPanel';

/** An anchor in chart-frame pixels: the point the panel hangs from. */
interface Anchor {
  readonly x: number;
  readonly y: number;
}

/** The four boxes the placement reads: the frame's box and the panel's own. */
interface Boxes {
  frameWidth: number;
  frameHeight: number;
  panelWidth: number;
  panelHeight: number;
}

/** What the simulated page reports: its boxes and the frame every element calls its offsetParent. */
interface Page {
  readonly boxes: Boxes;
  readonly frame: HTMLElement | null;
}

/** The form text every case mounts inside the panel. */
const FORM_TEXT = 'Order form';

/** A 500x360 frame around a 100x60 form: the left limit is 8, the right 392, the bottom 292. */
const ROOMY_BOXES: Boxes = { frameWidth: 500, frameHeight: 360, panelWidth: 100, panelHeight: 60 };

/** A page that gives the panel no layout box at all. */
const NO_FRAME_PAGE: Page = {
  boxes: { frameWidth: 0, frameHeight: 0, panelWidth: 0, panelHeight: 0 },
  frame: null,
};

/** A frame element reporting `boxes`, the way a laid-out browser would. */
function frameElement(boxes: Boxes): HTMLElement {
  const frame = document.createElement('div');
  Object.defineProperty(frame, 'clientWidth', { configurable: true, get: () => boxes.frameWidth });
  Object.defineProperty(frame, 'clientHeight', { configurable: true, get: () => boxes.frameHeight });
  return frame;
}

/** A page that lays the panel out inside a frame of `boxes`; the page keeps its own copy to let a case grow it. */
function framedPage(boxes: Boxes): Page {
  const live: Boxes = { ...boxes };
  return { boxes: live, frame: frameElement(live) };
}

/** The DOM reads the placement makes, so a case can hand them to a simulated page and put them back. */
const LAYOUT_READS = ['offsetParent', 'offsetWidth', 'offsetHeight'] as const;

const ORIGINAL_READS = LAYOUT_READS.map(
  (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
);

/** Makes jsdom report `page` as the panel's layout, since jsdom has no layout of its own. */
function showPage(page: Page): void {
  Object.defineProperties(HTMLElement.prototype, {
    offsetParent: { configurable: true, get: () => page.frame },
    offsetWidth: { configurable: true, get: () => page.boxes.panelWidth },
    offsetHeight: { configurable: true, get: () => page.boxes.panelHeight },
  });
}

/** Puts jsdom's own reads back, so no case ever sees the previous case's page. */
function restoreLayoutReads(): void {
  for (const [name, descriptor] of ORIGINAL_READS) {
    if (descriptor === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, name);
      continue;
    }
    Object.defineProperty(HTMLElement.prototype, name, descriptor);
  }
}

/** One ResizeObserver the panel built: what it watches, whether it was torn down and a way to fire it. */
interface ObserverSpy {
  readonly watched: Element[];
  disconnected: boolean;
  resize(): void;
}

const observers: ObserverSpy[] = [];

/** The ResizeObserver jsdom does not ship: it records what the panel asks of the observer it builds. */
function ResizeObserverRecorder(callback: ResizeObserverCallback): ResizeObserver {
  const spy: ObserverSpy = {
    watched: [],
    disconnected: false,
    resize: () => callback([], instance),
  };
  const instance: ResizeObserver = {
    observe: (target: Element) => {
      spy.watched.push(target);
    },
    unobserve: (target: Element) => {
      const index = spy.watched.indexOf(target);
      if (index >= 0) {
        spy.watched.splice(index, 1);
      }
    },
    disconnect: () => {
      spy.disconnected = true;
      spy.watched.length = 0;
    },
  };
  observers.push(spy);
  return instance;
}

/** The observer the panel built in the given creation order, so a case can fire it or see its teardown. */
function observerAt(index: number): ObserverSpy {
  const spy = observers[index];
  if (spy === undefined) {
    throw new Error(`the panel built ${observers.length} observers, not ${index + 1}`);
  }
  return spy;
}

/** The panel as a case mounts it: hanging from an anchor, holding the form text, reporting dismissals. */
interface FormPanelProps extends Anchor {
  readonly label: string;
  readonly onDismiss: () => void;
}

function FormPanel({ x, y, label, onDismiss }: FormPanelProps): ReactElement {
  return (
    <ChartAnchoredPanel x={x} y={y} onDismiss={onDismiss}>
      <span>{label}</span>
    </ChartAnchoredPanel>
  );
}

/** The div the panel component rendered inside `container`. */
function renderedPanel(container: HTMLElement): HTMLElement {
  const panel = container.firstElementChild;
  if (!(panel instanceof HTMLElement)) {
    throw new Error('the panel rendered no element');
  }
  return panel;
}

/** The mounted panel and the handles a case drives it by. */
interface MountedPanel {
  readonly panel: HTMLElement;
  readonly onDismiss: Mock<() => void>;
  /** Rerenders the panel: another anchor moves it, another label rerenders it in place. */
  rerender(next: Anchor, label: string): void;
  unmount(): void;
}

/** Mounts the panel on `page` for `anchor`, with a fresh dismiss spy. */
function mountPanel(page: Page, anchor: Anchor): MountedPanel {
  showPage(page);
  const onDismiss = vi.fn<() => void>();
  const view = render(<FormPanel {...anchor} label={FORM_TEXT} onDismiss={onDismiss} />);
  return {
    panel: renderedPanel(view.container),
    onDismiss,
    rerender: (next, label) => view.rerender(<FormPanel {...next} label={label} onDismiss={onDismiss} />),
    unmount: () => view.unmount(),
  };
}

interface PlacementCase {
  readonly name: string;
  readonly boxes: Boxes;
  readonly anchor: Anchor;
  readonly left: number;
  readonly top: number;
}

/** Both sides of every limit the placement clamps to, hand-computed from the source. */
const PLACEMENTS: readonly PlacementCase[] = [
  { name: 'inside the frame', boxes: ROOMY_BOXES, anchor: { x: 140, y: 100 }, left: 140, top: 104 },
  { name: 'exactly on the left margin', boxes: ROOMY_BOXES, anchor: { x: 8, y: 100 }, left: 8, top: 104 },
  { name: 'one pixel into the left margin', boxes: ROOMY_BOXES, anchor: { x: 7, y: 100 }, left: 8, top: 104 },
  { name: 'left of the frame', boxes: ROOMY_BOXES, anchor: { x: -30, y: 100 }, left: 8, top: 104 },
  { name: 'exactly on the right limit', boxes: ROOMY_BOXES, anchor: { x: 392, y: 100 }, left: 392, top: 104 },
  { name: 'one pixel past the right limit', boxes: ROOMY_BOXES, anchor: { x: 393, y: 100 }, left: 392, top: 104 },
  { name: 'exactly on the top margin', boxes: ROOMY_BOXES, anchor: { x: 140, y: 4 }, left: 140, top: 8 },
  { name: 'one pixel into the top margin', boxes: ROOMY_BOXES, anchor: { x: 140, y: 3 }, left: 140, top: 8 },
  { name: 'one pixel below the top margin', boxes: ROOMY_BOXES, anchor: { x: 140, y: 5 }, left: 140, top: 9 },
  { name: 'exactly on the bottom limit', boxes: ROOMY_BOXES, anchor: { x: 140, y: 288 }, left: 140, top: 292 },
  { name: 'one pixel past the bottom limit', boxes: ROOMY_BOXES, anchor: { x: 140, y: 289 }, left: 140, top: 292 },
  {
    name: 'in a frame smaller than the panel',
    boxes: { frameWidth: 80, frameHeight: 40, panelWidth: 100, panelHeight: 60 },
    anchor: { x: 30, y: 20 },
    left: 8,
    top: 8,
  },
];

interface ReanchorCase {
  readonly name: string;
  readonly next: Anchor;
  readonly left: number;
  readonly top: number;
}

/** Where the panel lands when the anchor moves either side of either limit. */
const REANCHORS: readonly ReanchorCase[] = [
  { name: 'moves right past the right limit', next: { x: 420, y: 100 }, left: 392, top: 104 },
  { name: 'drops past the bottom limit', next: { x: 140, y: 300 }, left: 140, top: 292 },
  { name: 'returns inside the frame', next: { x: 20, y: 30 }, left: 20, top: 34 },
];

/** Gives a case an empty slate: no observer carried over, and the fake ResizeObserver in place. */
function installObservers(): void {
  observers.length = 0;
  vi.stubGlobal('ResizeObserver', ResizeObserverRecorder);
}

beforeEach(installObservers);

afterEach(() => {
  cleanup();
  restoreLayoutReads();
  vi.unstubAllGlobals();
});

for (const entry of PLACEMENTS) {
  test(`the panel is placed ${entry.name}`, () => {
    const { panel } = mountPanel(framedPage(entry.boxes), entry.anchor);

    expect([panel.style.left, panel.style.top], entry.name).toEqual([`${entry.left}px`, `${entry.top}px`]);
  });
}

test('a panel with no frame keeps its anchor origin, builds no observer and unmounts without error', () => {
  const mounted = mountPanel(NO_FRAME_PAGE, { x: 140, y: 100 });

  expect(mounted.panel.style.left).toBe('140px');
  expect(mounted.panel.style.top).toBe('104px');
  expect(observers).toEqual([]);
  expect(() => mounted.unmount()).not.toThrow();
});

test('the panel watches itself, so a form that grows inside it is noticed', () => {
  const { panel } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  expect(observers).toHaveLength(1);
  expect(observerAt(0).watched).toEqual([panel]);
  expect(observerAt(0).disconnected).toBe(false);
});

test('a form that grows pulls the panel back inside the right margin', () => {
  const page = framedPage(ROOMY_BOXES);
  const { panel } = mountPanel(page, { x: 140, y: 100 });
  expect(panel.style.left).toBe('140px');

  // 500 - 400 - 8 = 92, so the anchor's 140 no longer fits inside the right margin.
  page.boxes.panelWidth = 400;
  act(() => observerAt(0).resize());

  expect(panel.style.left).toBe('92px');
  expect(panel.style.top).toBe('104px');
});

for (const entry of REANCHORS) {
  test(`a new anchor that ${entry.name} places the panel again on a fresh observer`, () => {
    const { panel, rerender } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

    rerender(entry.next, FORM_TEXT);

    expect(panel.style.left).toBe(`${entry.left}px`);
    expect(panel.style.top).toBe(`${entry.top}px`);
    expect(observers).toHaveLength(2);
    expect(observerAt(0).disconnected).toBe(true);
    expect(observerAt(0).watched).toEqual([]);
    expect(observerAt(1).disconnected).toBe(false);
    expect(observerAt(1).watched).toEqual([panel]);
  });
}

test('a rerender on the same anchor neither places the panel again nor rebuilds its observer', () => {
  const { panel, rerender } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  rerender({ x: 140, y: 100 }, 'Second form');

  expect(screen.getByText('Second form').parentElement).toBe(panel);
  expect(panel.style.left).toBe('140px');
  expect(observers).toHaveLength(1);
  expect(observerAt(0).disconnected).toBe(false);
  expect(observerAt(0).watched).toEqual([panel]);
});

test('unmounting the panel disconnects the observer it built', () => {
  const mounted = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  mounted.unmount();

  expect(observerAt(0).disconnected).toBe(true);
  expect(observerAt(0).watched).toEqual([]);
});

test('the panel paints its children inside the anchored div', () => {
  const { panel } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  expect(panel.className).toBe('chart-anchored-panel');
  expect(panel.contains(screen.getByText(FORM_TEXT))).toBe(true);
});

test('a press on the panel or on a child inside it does not dismiss it', () => {
  const { panel, onDismiss } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  fireEvent.pointerDown(panel);
  fireEvent.pointerDown(screen.getByText(FORM_TEXT));

  expect(onDismiss).not.toHaveBeenCalled();
});

test('every press outside the panel dismisses it', () => {
  const { onDismiss } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  fireEvent.pointerDown(document.documentElement);
  expect(onDismiss).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(document.body);
  expect(onDismiss).toHaveBeenCalledTimes(2);
});

test('Escape dismisses the panel and no other key does', () => {
  const { onDismiss } = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });

  fireEvent.keyDown(document, { key: 'Tab' });
  expect(onDismiss).not.toHaveBeenCalled();

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('an unmounted panel hears neither Escape nor a press outside', () => {
  const mounted = mountPanel(framedPage(ROOMY_BOXES), { x: 140, y: 100 });
  mounted.unmount();

  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.pointerDown(document.body);

  expect(mounted.onDismiss).not.toHaveBeenCalled();
});

test('the server snapshot carries the anchor origin, since no placement has run yet', () => {
  const markup = renderToString(
    <ChartAnchoredPanel x={140} y={100} onDismiss={vi.fn<() => void>()}>
      <span>{FORM_TEXT}</span>
    </ChartAnchoredPanel>,
  );

  expect(markup).toContain('class="chart-anchored-panel"');
  expect(markup).toContain('left:140px');
  expect(markup).toContain('top:104px');
});
