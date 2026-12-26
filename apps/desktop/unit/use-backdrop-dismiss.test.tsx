// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useBackdropDismiss } from '../src/shared/ui/dialog/useBackdropDismiss';

afterEach(cleanup);

/** The two parts of a modal a pointer can land on: the backdrop itself and the panel it holds. */
type Part = 'backdrop' | 'panel';

/** One event of a gesture: a press or a click, and the part of the modal it lands on. */
type Step = readonly [kind: 'down' | 'click', part: Part];

interface GestureCase {
  readonly name: string;
  /** Whether a drop-down or colour picker is open while the gesture runs. */
  readonly popupOpen: boolean;
  /** The events the user fires, in order. */
  readonly steps: readonly Step[];
  /** How often the gesture closes the modal. */
  readonly closes: number;
}

/** Every gesture the backdrop has to tell apart, with the closes the hook's rule earns it. */
const GESTURE_CASES: readonly GestureCase[] = [
  {
    name: 'closes the modal when the press starts and ends on the backdrop',
    popupOpen: false,
    steps: [
      ['down', 'backdrop'],
      ['click', 'backdrop'],
    ],
    closes: 1,
  },
  {
    name: 'closes nothing more when the backdrop is clicked again without a new press',
    popupOpen: false,
    steps: [
      ['down', 'backdrop'],
      ['click', 'backdrop'],
      ['click', 'backdrop'],
    ],
    closes: 1,
  },
  {
    name: 'ignores a drag that starts on the panel and is released over the backdrop',
    popupOpen: false,
    steps: [
      ['down', 'panel'],
      ['click', 'backdrop'],
    ],
    closes: 0,
  },
  {
    name: 'ignores a press that starts on the backdrop and ends on the panel',
    popupOpen: false,
    steps: [
      ['down', 'backdrop'],
      ['click', 'panel'],
    ],
    closes: 0,
  },
  {
    name: 'ignores a press that starts on the backdrop while a popup is open',
    popupOpen: true,
    steps: [
      ['down', 'backdrop'],
      ['click', 'backdrop'],
    ],
    closes: 0,
  },
  {
    name: 'ignores a click on the backdrop the hook saw no press for',
    popupOpen: false,
    steps: [['click', 'backdrop']],
    closes: 0,
  },
];

/** A modal whose backdrop carries the hook's handlers around the panel that fills it. */
function Modal({ dismiss, popupOpen }: { dismiss: () => void; popupOpen: () => boolean }) {
  const handlers = useBackdropDismiss(dismiss, popupOpen);
  return (
    <div data-testid="backdrop" {...handlers}>
      <span data-testid="panel" />
    </div>
  );
}

/** Fires the gesture's events at the part each one lands on, in the order the user made them. */
function fireGesture(steps: readonly Step[]): void {
  for (const [kind, part] of steps) {
    const target = screen.getByTestId(part);
    if (kind === 'down') {
      fireEvent.pointerDown(target);
    } else {
      fireEvent.click(target);
    }
  }
}

for (const gesture of GESTURE_CASES) {
  test(gesture.name, () => {
    const dismiss = vi.fn<() => void>();
    render(<Modal dismiss={dismiss} popupOpen={() => gesture.popupOpen} />);

    fireGesture(gesture.steps);

    expect(dismiss).toHaveBeenCalledTimes(gesture.closes);
  });
}
