// @vitest-environment jsdom
import { Profiler, useRef, type ReactElement, type ReactNode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useDraggablePanel } from '../src/shared/ui/dialog/useDraggablePanel';

/** The inner size of the simulated window the drag measures its reach in. */
const WINDOW_SIZE = { width: 1024, height: 768 };

/** Where the modal puts the panel before any drag: 400 wide, 100 from the left edge and 60 from the top. */
const MODAL_PLACE = { left: 100, top: 60, width: 400 };

/** The pointer that presses the handle: a drag follows only the pointer that pressed it. */
const PRESSED_POINTER_ID = 1;

/** One point the pointer stands at. */
interface PointerPoint {
  readonly x: number;
  readonly y: number;
}

/** Where each press lands: every case's move is measured from here. */
const PRESS_POINT: PointerPoint = { x: 500, y: 300 };

/** Where a move lands: 200 right and 50 down, both of them inside the window's reach. */
const DRAG_TO: PointerPoint = { x: 700, y: 350 };

/** The panel's box, as far as the drag reads it: its left edge, its top edge and its width. */
interface PanelBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/** One mounted panel, with the layout, window and commit controls its drag is told through. */
interface PanelRig {
  /** The header whose press starts a drag. */
  readonly header: HTMLElement;
  /** The offset style the hook last rendered on the panel. */
  readonly translate: () => string | null;
  /** How many commits the panel's renders took so far. */
  readonly commits: () => number;
  /** Reports the panel's box where the layout now puts it: its left and top inside the window. */
  readonly place: (left: number, top: number) => void;
  /** Removes the panel from the page. */
  readonly unmount: () => void;
}

/** The panel a drag lives on: the hook's offset style lands on the panel, its press handler on the header. */
function DraggablePanel({ children }: { readonly children?: ReactNode }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { panelStyle, onHandlePointerDown } = useDraggablePanel(panelRef);
  return (
    <div data-testid="panel" ref={panelRef} data-translate={panelStyle.translate}>
      <div data-testid="header" onPointerDown={onHandlePointerDown}>
        {children}
      </div>
    </div>
  );
}

/** Sets the window's inner size, the only thing the drag's limits read of the window. */
function sizeWindow(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

/** Reports the panel's box where the layout would: the drag measures its left, top and width only. */
function placePanel(panel: HTMLElement, box: PanelBox): void {
  Object.defineProperty(panel, 'getBoundingClientRect', { configurable: true, value: () => box });
}

/** The page has no pointer capture, so the handle only has to accept the claim the drag makes on it. */
function acceptPointerCapture(header: HTMLElement): void {
  Object.defineProperty(header, 'setPointerCapture', { configurable: true, value: () => undefined });
}

/** The pointer event the simulated page reports: no PointerEvent exists, so a MouseEvent carries its data. */
function pointerEvent(type: string, point: PointerPoint): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: point.x,
    clientY: point.y,
  });
  Object.defineProperty(event, 'pointerId', { configurable: true, value: PRESSED_POINTER_ID });
  return event;
}

/** Sends one pointer event at `target` and lets the panel settle before the assertion reads it. */
function sendPointer(type: string, target: Element, point: PointerPoint): void {
  act(() => {
    target.dispatchEvent(pointerEvent(type, point));
  });
}

/** Resizes the window and tells the page, the way the browser does when its frame changes. */
function resizeWindow(width: number, height: number): void {
  sizeWindow(width, height);
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

/** Mounts the panel with `children` inside its header, and a layout that puts it where the modal does. */
function mountPanel(children?: ReactNode): PanelRig {
  const commits = { count: 0 };
  const view = render(
    <Profiler
      id="panel"
      onRender={() => {
        commits.count += 1;
      }}
    >
      <DraggablePanel>{children}</DraggablePanel>
    </Profiler>,
  );
  const panel = screen.getByTestId('panel');
  const header = screen.getByTestId('header');
  placePanel(panel, MODAL_PLACE);
  acceptPointerCapture(header);
  return {
    header,
    translate: () => panel.getAttribute('data-translate'),
    commits: () => commits.count,
    place: (left, top) => placePanel(panel, { ...MODAL_PLACE, left, top }),
    unmount: () => {
      view.unmount();
    },
  };
}

/** Runs `run` and counts the errors the page reported for a listener that threw inside it. */
function countReportedErrors(run: () => void): number {
  let reported = 0;
  const record = (event: ErrorEvent): void => {
    reported += 1;
    event.preventDefault();
  };
  window.addEventListener('error', record);
  try {
    run();
  } finally {
    window.removeEventListener('error', record);
  }
  return reported;
}

/** Presses, drags to the case's point and lets go, leaving the panel's box moved by the drag. */
function dragBy(rig: PanelRig, to: PointerPoint): void {
  sendPointer('pointerdown', rig.header, PRESS_POINT);
  sendPointer('pointermove', rig.header, to);
  sendPointer('pointerup', rig.header, to);
  rig.place(MODAL_PLACE.left + (to.x - PRESS_POINT.x), MODAL_PLACE.top + (to.y - PRESS_POINT.y));
}

/** The controls inside a header that own their press: each one leaves the panel where it stands. */
const HEADER_CONTROLS: readonly { readonly name: string; readonly control: ReactElement }[] = [
  { name: 'a button', control: <button type="button">×</button> },
  { name: 'a link', control: <a href="#ticket">open</a> },
  { name: 'an input', control: <input type="text" /> },
  { name: 'a select', control: <select /> },
  { name: 'a textarea', control: <textarea /> },
  { name: 'a role="button" element', control: <div role="button">apply</div> },
  { name: 'a contenteditable element', control: <div contentEditable="true" /> },
];

/** The extremes a drag from the modal's place stops at, and the offset each one settles on. */
const LIMIT_CASES: readonly { readonly name: string; readonly to: PointerPoint; readonly translate: string }[] = [
  { name: 'right', to: { x: 3000, y: PRESS_POINT.y }, translate: '876px 0px' },
  { name: 'left', to: { x: -2000, y: PRESS_POINT.y }, translate: '-452px 0px' },
  { name: 'down', to: { x: PRESS_POINT.x, y: 3000 }, translate: '0px 660px' },
  { name: 'up', to: { x: PRESS_POINT.x, y: -2000 }, translate: '0px -60px' },
];

/** The window each resize case leaves, and the offset it re-clamps the standing drag to. */
const RESIZE_CASES: readonly {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly translate: string;
}[] = [
  {
    name: 'a window that narrows to 200 clamps the standing drag sideways',
    width: 200,
    height: WINDOW_SIZE.height,
    translate: '52px 50px',
  },
  {
    name: 'a window that shortens to 150 clamps the standing drag downwards',
    width: WINDOW_SIZE.width,
    height: 150,
    translate: '200px 42px',
  },
];

beforeEach(() => {
  sizeWindow(WINDOW_SIZE.width, WINDOW_SIZE.height);
});

afterEach(() => {
  cleanup();
});

test('the panel starts undragged and then follows the pointer that pressed its header', () => {
  const rig = mountPanel();

  expect(rig.translate()).toBe('0px 0px');

  sendPointer('pointerdown', rig.header, PRESS_POINT);
  sendPointer('pointermove', rig.header, DRAG_TO);

  expect(rig.translate()).toBe('200px 50px');
});

for (const control of HEADER_CONTROLS) {
  test(`a press on ${control.name} in the header stays the control's press, so the panel does not move`, () => {
    const rig = mountPanel(control.control);
    const pressed = rig.header.firstElementChild;
    if (!(pressed instanceof HTMLElement)) {
      throw new Error('the header rendered no control to press');
    }

    sendPointer('pointerdown', pressed, PRESS_POINT);
    sendPointer('pointermove', rig.header, DRAG_TO);

    expect(rig.translate()).toBe('0px 0px');
  });
}

for (const limitCase of LIMIT_CASES) {
  test(`a drag past the window's ${limitCase.name} edge keeps the handle in reach`, () => {
    const rig = mountPanel();
    sendPointer('pointerdown', rig.header, PRESS_POINT);

    sendPointer('pointermove', rig.header, limitCase.to);

    expect(rig.translate()).toBe(limitCase.translate);
  });
}

test('letting the pointer go ends the drag, so the moves after it leave the panel where it stands', () => {
  const rig = mountPanel();
  sendPointer('pointerdown', rig.header, PRESS_POINT);
  sendPointer('pointermove', rig.header, DRAG_TO);
  sendPointer('pointerup', rig.header, DRAG_TO);

  sendPointer('pointermove', rig.header, { x: 900, y: 500 });

  expect(rig.translate()).toBe('200px 50px');
});

test('a move that reaches a drag already dropped changes nothing and reports nothing', () => {
  const rig = mountPanel();
  // A second press takes the handle over without dropping the first drag's listener, so that listener
  // outlives the release and hands the drag a move of its own.
  sendPointer('pointerdown', rig.header, PRESS_POINT);
  sendPointer('pointerdown', rig.header, PRESS_POINT);
  sendPointer('pointerup', rig.header, DRAG_TO);

  const reported = countReportedErrors(() => {
    sendPointer('pointermove', rig.header, DRAG_TO);
  });

  expect(reported).toBe(0);
  expect(rig.translate()).toBe('0px 0px');
});

for (const resizeCase of RESIZE_CASES) {
  test(resizeCase.name, () => {
    const rig = mountPanel();
    dragBy(rig, DRAG_TO);

    resizeWindow(resizeCase.width, resizeCase.height);

    expect(rig.translate()).toBe(resizeCase.translate);
  });
}

test('a resize that leaves the standing drag in reach renders the panel once where it stands', () => {
  const rig = mountPanel();
  dragBy(rig, DRAG_TO);
  const commits = rig.commits();

  resizeWindow(WINDOW_SIZE.width, WINDOW_SIZE.height);

  // A resize writes the re-clamped offset, which here is the offset the panel already stands at, so the write
  // costs the panel one render and moves nothing.
  expect(rig.commits()).toBe(commits + 1);
  expect(rig.translate()).toBe('200px 50px');
});

test('a panel unmounted with no drag to drop aborts nothing it never held', () => {
  const idle = mountPanel();
  expect(() => idle.unmount()).not.toThrow();

  const released = mountPanel();
  dragBy(released, DRAG_TO);
  expect(() => released.unmount()).not.toThrow();
});
