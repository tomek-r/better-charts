// @vitest-environment jsdom
import type { PointerEvent as ReactPointerEvent } from 'react';
import { expect, test } from 'vitest';
import { dragHandlers, type PointerPoint } from '../src/shared/ui/colorPicker/customColorEditor/dragHandlers';

/** The box a control reports: the simulated page lays nothing out, so every case states its own. */
interface ControlBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where one pointer is: which pointer it is, and in page pixels where it presses or moves. */
interface PointerSample {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** The element one drag runs on: the pointers it captures, those it released and the points it reported. */
interface DragControl {
  /** The pointers the element still captures. */
  readonly captured: Set<number>;
  /** Every pointer the handlers asked the element to release, oldest first. */
  readonly released: readonly number[];
  /** Every point the handlers handed to onDrag, oldest first. */
  readonly points: readonly PointerPoint[];
  down(sample: PointerSample): void;
  move(sample: PointerSample): void;
  up(pointerId: number): void;
}

/** One press into the box of the press cases, and the point of the control that press reports. */
interface PressCase {
  readonly name: string;
  readonly clientX: number;
  readonly clientY: number;
  readonly point: PointerPoint;
}

/** The box every press case reports: a hundred wide from ten, and forty tall from twenty. */
const PRESS_BOX: ControlBox = { left: 10, top: 20, width: 100, height: 40 };

/** Presses inside the box, on its two corners and outside it, so every clamp of 0..1 is read on both axes. */
const PRESS_CASES: readonly PressCase[] = [
  { name: 'inside the box', clientX: 35, clientY: 40, point: { x: 0.25, y: 0.5 } },
  { name: 'on the top-left corner', clientX: 10, clientY: 20, point: { x: 0, y: 0 } },
  { name: 'on the bottom-right corner', clientX: 110, clientY: 60, point: { x: 1, y: 1 } },
  { name: 'left of and below the box', clientX: 0, clientY: 100, point: { x: 0, y: 1 } },
];

/** The rect of one box: the edges and size the handlers read, and the rest a DOMRect carries. */
function rectOf(box: ControlBox): DOMRect {
  const { left, top, width, height } = box;
  const rect = { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
  return { ...rect, toJSON: () => rect };
}

/** A pointer event on one element: the handlers read only which element it hits and where the pointer is. */
function pointerEventOn(element: HTMLElement, sample: PointerSample): ReactPointerEvent<HTMLElement> {
  return { ...sample, currentTarget: element } as unknown as ReactPointerEvent<HTMLElement>;
}

/** One control under the handlers of a fresh drag: its own box, its own captures and the points it reported. */
function dragControl(box: ControlBox): DragControl {
  const captured = new Set<number>();
  const released: number[] = [];
  const points: PointerPoint[] = [];
  const element = document.createElement('div');
  const rect = rectOf(box);
  element.getBoundingClientRect = () => rect;
  element.setPointerCapture = (pointerId: number) => {
    captured.add(pointerId);
  };
  element.hasPointerCapture = (pointerId: number) => captured.has(pointerId);
  element.releasePointerCapture = (pointerId: number) => {
    released.push(pointerId);
    captured.delete(pointerId);
  };
  const handlers = dragHandlers((point) => points.push(point));
  return {
    captured,
    released,
    points,
    down: (sample) => handlers.onPointerDown(pointerEventOn(element, sample)),
    move: (sample) => handlers.onPointerMove(pointerEventOn(element, sample)),
    up: (pointerId) => handlers.onPointerUp(pointerEventOn(element, { pointerId, clientX: 0, clientY: 0 })),
  };
}

test('one drag hands back the pointer down, move and up handlers', () => {
  const handlers = dragHandlers(() => undefined);

  expect(Object.keys(handlers)).toStrictEqual(['onPointerDown', 'onPointerMove', 'onPointerUp']);
});

for (const press of PRESS_CASES) {
  test(`a pointer pressed ${press.name} captures it and reports the point it landed on`, () => {
    const control = dragControl(PRESS_BOX);

    control.down({ pointerId: 7, clientX: press.clientX, clientY: press.clientY });

    expect(control.points).toStrictEqual([press.point]);
    expect(control.captured).toStrictEqual(new Set([7]));
  });
}

test('a pointer move the control captured reports the point the pointer moved to', () => {
  const control = dragControl(PRESS_BOX);
  control.down({ pointerId: 7, clientX: 10, clientY: 20 });

  control.move({ pointerId: 7, clientX: 60, clientY: 40 });

  expect(control.points).toStrictEqual([
    { x: 0, y: 0 },
    { x: 0.5, y: 0.5 },
  ]);
});

test('a pointer move the control did not capture reports nothing, holding no pointer or another', () => {
  const control = dragControl(PRESS_BOX);

  control.move({ pointerId: 7, clientX: 60, clientY: 40 });
  control.down({ pointerId: 8, clientX: 10, clientY: 20 });
  control.move({ pointerId: 7, clientX: 60, clientY: 40 });

  expect(control.points).toStrictEqual([{ x: 0, y: 0 }]);
});

test('a pointer up releases the capture the control holds for that pointer', () => {
  const control = dragControl(PRESS_BOX);
  control.down({ pointerId: 7, clientX: 35, clientY: 40 });

  control.up(7);

  expect(control.released).toStrictEqual([7]);
  expect(control.captured).toStrictEqual(new Set());
});

test('a pointer up of a pointer the control does not hold releases nothing', () => {
  const control = dragControl(PRESS_BOX);
  control.down({ pointerId: 7, clientX: 35, clientY: 40 });

  control.up(8);

  expect(control.released).toStrictEqual([]);
  expect(control.captured).toStrictEqual(new Set([7]));
});
