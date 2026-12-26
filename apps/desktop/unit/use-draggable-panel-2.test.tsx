// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useDraggablePanel } from '../src/shared/ui/dialog/useDraggablePanel';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

interface DragPanelProps {
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly attach: boolean;
}

interface DragRig {
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly panel: HTMLElement;
  readonly header: HTMLElement;
  readonly translate: HTMLElement;
  readonly unmount: () => void;
}

const FULL_WINDOW: Size = { width: 1000, height: 800 };
const BASE_RECT: Box = { left: 200, top: 100, width: 300, height: 200 };

type PointerEventName = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

interface PointerInit {
  readonly x: number;
  readonly y: number;
  readonly button?: number;
}

function setWindowSize(size: Size): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: size.width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: size.height });
}

function setRect(element: HTMLElement, box: Box): void {
  element.getBoundingClientRect = () => ({
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
    toJSON: () => ({}),
  });
}

function dispatchPointer(target: Element, type: PointerEventName, init: PointerInit): void {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: init.button ?? 0,
        clientX: init.x,
        clientY: init.y,
      }),
    );
  });
}

function resizeWindow(): void {
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

function withCaughtErrors(run: () => void): readonly unknown[] {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error);
    event.preventDefault();
  };
  window.addEventListener('error', onError);
  try {
    run();
  } catch (error) {
    errors.push(error);
  } finally {
    window.removeEventListener('error', onError);
  }
  return errors;
}

function DragPanel({ panelRef, attach }: DragPanelProps) {
  const drag = useDraggablePanel(panelRef);
  return (
    <div>
      <span data-testid="translate">{String(drag.panelStyle.translate)}</span>
      <div ref={attach ? panelRef : null} data-testid="panel">
        <div data-testid="header" onPointerDown={drag.onHandlePointerDown}>
          <button type="button" data-testid="close">
            ×
          </button>
        </div>
      </div>
    </div>
  );
}

function renderDragPanel(attach = true): DragRig {
  const panelRef: RefObject<HTMLDivElement | null> = { current: null };
  const view = render(<DragPanel panelRef={panelRef} attach={attach} />);
  const panel = screen.getByTestId('panel');
  const header = screen.getByTestId('header');
  setRect(panel, BASE_RECT);
  header.setPointerCapture = vi.fn<(pointerId: number) => void>();
  return {
    panelRef,
    panel,
    header,
    translate: screen.getByTestId('translate'),
    unmount: () => view.unmount(),
  };
}

function dragPanel(rig: DragRig, from: Point, to: Point): void {
  dispatchPointer(rig.header, 'pointerdown', { x: from.x, y: from.y });
  dispatchPointer(rig.header, 'pointermove', { x: to.x, y: to.y });
  dispatchPointer(rig.header, 'pointerup', { x: to.x, y: to.y });
}

beforeEach(() => {
  setWindowSize(FULL_WINDOW);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('a primary press on the header drags the panel by the pointer delta from a non-zero press point', () => {
  const rig = renderDragPanel();
  expect(rig.translate.textContent).toBe('0px 0px');

  dispatchPointer(rig.header, 'pointerdown', { x: 500, y: 400 });
  dispatchPointer(rig.header, 'pointermove', { x: 510, y: 430 });

  expect(rig.translate.textContent).toBe('10px 30px');
});

interface BlockedPress {
  readonly name: string;
  readonly target: 'header' | 'close';
  readonly button: number;
}

const BLOCKED_PRESSES: readonly BlockedPress[] = [
  { name: 'a right-button press on the header', target: 'header', button: 1 },
  { name: 'a primary press on the close button', target: 'close', button: 0 },
];

for (const blocked of BLOCKED_PRESSES) {
  test(`${blocked.name} does not start a drag`, () => {
    const rig = renderDragPanel();
    const target = blocked.target === 'header' ? rig.header : screen.getByTestId('close');

    dispatchPointer(target, 'pointerdown', { x: 500, y: 400, button: blocked.button });
    dispatchPointer(rig.header, 'pointermove', { x: 520, y: 420 });

    expect(rig.translate.textContent).toBe('0px 0px');
  });
}

test('a press without a panel returns without starting a drag or throwing', () => {
  const rig = renderDragPanel(false);
  const errors = withCaughtErrors(() => {
    dispatchPointer(rig.header, 'pointerdown', { x: 500, y: 400 });
    dispatchPointer(rig.header, 'pointermove', { x: 510, y: 430 });
  });

  expect(errors).toEqual([]);
  expect(rig.translate.textContent).toBe('0px 0px');
});

test('a second drag moves on from the standing offset and clamps from the panel original place', () => {
  const rig = renderDragPanel();
  dragPanel(rig, { x: 500, y: 400 }, { x: 510, y: 430 });
  expect(rig.translate.textContent).toBe('10px 30px');

  setRect(rig.panel, { left: 210, top: 130, width: 300, height: 200 });
  dispatchPointer(rig.header, 'pointerdown', { x: 520, y: 500 });
  dispatchPointer(rig.header, 'pointermove', { x: 540, y: 510 });
  expect(rig.translate.textContent).toBe('30px 40px');

  dispatchPointer(rig.header, 'pointermove', { x: 1300, y: 1200 });
  expect(rig.translate.textContent).toBe('752px 652px');
});

interface AxisCase {
  readonly name: string;
  readonly from: Point;
  readonly to: Point;
  readonly rect: Box;
  readonly windowSize: Size;
  readonly standing: string;
  readonly clamped: string;
}

const AXIS_CASES: readonly AxisCase[] = [
  {
    name: 'horizontal',
    from: { x: 500, y: 400 },
    to: { x: 900, y: 400 },
    rect: { left: 600, top: 100, width: 300, height: 200 },
    windowSize: { width: 500, height: 800 },
    standing: '400px 0px',
    clamped: '252px 0px',
  },
  {
    name: 'vertical',
    from: { x: 500, y: 400 },
    to: { x: 500, y: 800 },
    rect: { left: 200, top: 500, width: 300, height: 200 },
    windowSize: { width: 1000, height: 450 },
    standing: '0px 400px',
    clamped: '0px 302px',
  },
];

for (const axis of AXIS_CASES) {
  test(`a resize re-clamps a ${axis.name}-only drag`, () => {
    const rig = renderDragPanel();
    dragPanel(rig, axis.from, axis.to);
    expect(rig.translate.textContent).toBe(axis.standing);

    setRect(rig.panel, axis.rect);
    setWindowSize(axis.windowSize);
    resizeWindow();

    expect(rig.translate.textContent).toBe(axis.clamped);
  });
}

test('a resize does not re-clamp an undragged panel', () => {
  const rig = renderDragPanel();
  setWindowSize({ width: 100, height: 800 });
  resizeWindow();

  expect(rig.translate.textContent).toBe('0px 0px');
});

test('a resize after the panel is gone does nothing instead of throwing', () => {
  const rig = renderDragPanel();
  dragPanel(rig, { x: 500, y: 400 }, { x: 900, y: 800 });
  rig.panelRef.current = null;
  setWindowSize({ width: 500, height: 450 });
  const errors = withCaughtErrors(resizeWindow);

  expect(errors).toEqual([]);
  expect(rig.translate.textContent).toBe('400px 400px');
});

test('a drag back to zero removes the resize listener before the next resize', () => {
  const rig = renderDragPanel();
  dragPanel(rig, { x: 500, y: 400 }, { x: 900, y: 800 });
  setRect(rig.panel, { left: 600, top: 500, width: 300, height: 200 });
  dragPanel(rig, { x: 700, y: 700 }, { x: 300, y: 300 });
  expect(rig.translate.textContent).toBe('0px 0px');

  setRect(rig.panel, BASE_RECT);
  setWindowSize({ width: 100, height: 800 });
  resizeWindow();

  expect(rig.translate.textContent).toBe('0px 0px');
});

test('unmounting during a drag aborts the pointer listeners', () => {
  const rig = renderDragPanel();
  const abort = vi.spyOn(AbortController.prototype, 'abort');
  dispatchPointer(rig.header, 'pointerdown', { x: 500, y: 400 });

  expect(abort).not.toHaveBeenCalled();
  rig.unmount();
  expect(abort).toHaveBeenCalledTimes(1);
});
