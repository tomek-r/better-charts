// @vitest-environment jsdom
import { Profiler, useRef } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useDraggablePanel } from '../src/shared/ui/dialog/useDraggablePanel';

type Placement = readonly [left: number, top: number, width: number, height: number];
type Viewport = readonly [width: number, height: number];
type PointerPhase = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

interface Harness {
  readonly probe: { renders: number };
  readonly panel: HTMLElement;
  readonly handle: HTMLElement;
  readonly unmount: () => void;
}

const BASE_PLACEMENT: Placement = [200, 100, 300, 200];

function sizeViewport([width, height]: Viewport): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

function placePanel(element: HTMLElement, [left, top, width, height]: Placement): void {
  element.getBoundingClientRect = () => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  });
}

function firePointer(target: Element, phase: PointerPhase, x: number, y: number): void {
  act(() => {
    target.dispatchEvent(new MouseEvent(phase, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  });
}

const emitResize = (): void => {
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
};

function DragHarness() {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const drag = useDraggablePanel(panelRef);
  return (
    <div>
      <span data-testid="translate">{String(drag.panelStyle.translate)}</span>
      <div ref={panelRef} data-testid="panel">
        <div data-testid="handle" onPointerDown={drag.onHandlePointerDown} />
      </div>
    </div>
  );
}

function renderHarness(): Harness {
  const probe = { renders: 0 };
  const view = render(
    <Profiler
      id="draggable-panel"
      onRender={() => {
        probe.renders += 1;
      }}
    >
      <DragHarness />
    </Profiler>,
  );
  const panel = screen.getByTestId('panel');
  const handle = screen.getByTestId('handle');
  placePanel(panel, BASE_PLACEMENT);
  handle.setPointerCapture = vi.fn<(pointerId: number) => void>();
  return { probe, panel, handle, unmount: () => view.unmount() };
}

function translateText(): string | null {
  return screen.getByTestId('translate').textContent;
}

function dragBy(handle: HTMLElement, fromX: number, fromY: number, toX: number, toY: number): void {
  firePointer(handle, 'pointerdown', fromX, fromY);
  firePointer(handle, 'pointermove', toX, toY);
  firePointer(handle, 'pointerup', toX, toY);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface ResizeCase {
  readonly name: string;
  readonly placement: Placement;
  readonly viewport: Viewport;
  readonly addedRenders: number;
  readonly translate: string;
}

const RESIZE_CASES: readonly ResizeCase[] = [
  {
    name: 'inside both limits keeps both axes unchanged',
    placement: [210, 130, 300, 200],
    viewport: [1000, 800],
    addedRenders: 1,
    translate: '10px 30px',
  },
  {
    name: 'at the low limit of both axes keeps both axes unchanged',
    placement: [-252, 0, 300, 200],
    viewport: [1000, 800],
    addedRenders: 1,
    translate: '10px 30px',
  },
  {
    name: 'at the high limit of both axes keeps both axes unchanged',
    placement: [210, 130, 300, 200],
    viewport: [258, 178],
    addedRenders: 1,
    translate: '10px 30px',
  },
  {
    name: 'past the high limit clamps only x',
    placement: [210, 130, 300, 200],
    viewport: [100, 800],
    addedRenders: 1,
    translate: '-148px 30px',
  },
  {
    name: 'past the high limit clamps only y',
    placement: [210, 130, 300, 200],
    viewport: [1000, 100],
    addedRenders: 1,
    translate: '10px -48px',
  },
  {
    name: 'past the high limit clamps both axes',
    placement: [210, 130, 300, 200],
    viewport: [100, 100],
    addedRenders: 1,
    translate: '-148px -48px',
  },
];

for (const resizeCase of RESIZE_CASES) {
  test(`a resize ${resizeCase.name}`, () => {
    sizeViewport([1000, 800]);
    const harness = renderHarness();
    dragBy(harness.handle, 500, 400, 510, 430);
    expect(translateText()).toBe('10px 30px');

    placePanel(harness.panel, resizeCase.placement);
    sizeViewport(resizeCase.viewport);
    const committed = harness.probe.renders;
    emitResize();

    // The resize re-clamps the standing offset and writes it back, so it costs the panel one commit whether
    // the clamp moved an axis or left both of them where they stood.
    expect({ addedRenders: harness.probe.renders - committed, translate: translateText() }).toEqual({
      addedRenders: resizeCase.addedRenders,
      translate: resizeCase.translate,
    });
  });
}

const DROP_CASES: readonly { readonly name: string; readonly phase: PointerPhase }[] = [
  { name: 'releasing the pointer', phase: 'pointerup' },
  { name: 'cancelling the pointer', phase: 'pointercancel' },
];

for (const drop of DROP_CASES) {
  test(`${drop.name} ends the drag so a later move changes nothing`, () => {
    sizeViewport([1000, 800]);
    const harness = renderHarness();
    firePointer(harness.handle, 'pointerdown', 500, 400);
    firePointer(harness.handle, 'pointermove', 510, 430);
    firePointer(harness.handle, drop.phase, 510, 430);
    const committed = harness.probe.renders;

    firePointer(harness.handle, 'pointermove', 600, 500);

    expect({ addedRenders: harness.probe.renders - committed, translate: translateText() }).toEqual({
      addedRenders: 0,
      translate: '10px 30px',
    });
  });
}

test('unmounting while the header is held aborts the pointer listeners once', () => {
  sizeViewport([1000, 800]);
  const abort = vi.spyOn(AbortController.prototype, 'abort');
  const harness = renderHarness();
  firePointer(harness.handle, 'pointerdown', 500, 400);
  expect(abort).not.toHaveBeenCalled();

  harness.unmount();

  expect(abort).toHaveBeenCalledTimes(1);
});
