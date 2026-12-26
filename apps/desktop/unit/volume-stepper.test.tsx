// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { VolumeStepper } from '../src/features/partial-close/VolumeStepper';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

/** A 0.50-lot position that closes in 0.10 steps, 0.10 at a time. */
const LIMITS: PartialCloseLimits = { volume: '0.50', min: '0.10', step: '0.10' };

const DECREASE = 'Decrease volume';
const INCREASE = 'Increase volume';

afterEach(cleanup);

interface StatefulStepperProps {
  readonly initialValue: string;
  readonly onEmit: (value: string) => void;
}

/** The partial-close form's field: the stepper owns no state, so the page stores the value it is handed. */
function StatefulStepper({ initialValue, onEmit }: StatefulStepperProps) {
  const [value, setValue] = useState(initialValue);
  return (
    <VolumeStepper
      limits={LIMITS}
      value={value}
      onChange={(next) => {
        onEmit(next);
        setValue(next);
      }}
    />
  );
}

interface StepperRig {
  readonly input: HTMLInputElement;
  /** Every volume the stepper asked the page to hold, oldest first. */
  readonly emitted: readonly string[];
}

/** Mounts the stepper on a page that stores its value and records every change it asked for. */
function renderStepper(initialValue: string): StepperRig {
  const emitted: string[] = [];
  render(
    <StatefulStepper
      initialValue={initialValue}
      onEmit={(next) => {
        emitted.push(next);
      }}
    />,
  );
  return { input: screen.getByLabelText<HTMLInputElement>('Volume to close'), emitted };
}

/** Sends the two native events a browser sends when a field loses focus; React reaches onBlur through one of them. */
function blurStepper(input: HTMLInputElement): void {
  fireEvent.blur(input);
  fireEvent.focusOut(input);
}

const BUTTONS: readonly { readonly name: string; readonly label: string }[] = [
  { name: DECREASE, label: '−' },
  { name: INCREASE, label: '+' },
];

test('renders the stepper controls around the volume field and the position volume in units', () => {
  const stepper = renderStepper('0.20');

  for (const button of BUTTONS) {
    const element = screen.getByRole('button', { name: button.name });
    expect(element.textContent, button.name).toBe(button.label);
    expect(element.getAttribute('type'), button.name).toBe('button');
    expect(element.className, button.name).toBe('action-button');
  }
  expect(stepper.input.value).toBe('0.20');
  expect(stepper.input.type).toBe('text');
  expect(stepper.input.getAttribute('inputmode')).toBe('decimal');
  expect(stepper.input.getAttribute('autocomplete')).toBe('off');
  expect(stepper.input.className).toBe('partial-volume-input');
  expect(stepper.input.parentElement?.className).toBe('partial-stepper');
  expect(screen.getByText('of 0.5 units').textContent).toBe('of 0.5 units');
  expect(screen.getByText('of 0.5 units').className).toBe('partial-of-total');
});

test('the volume field asks the browser to leave spell checking off', () => {
  const stepper = renderStepper('0.20');

  expect(stepper.input.getAttribute('spellcheck')).toBe('false');
});

interface StepCase {
  readonly name: string;
  readonly from: string;
  readonly button: string;
  readonly expected: string;
}

/** One click each way, hand-computed from the limits: 0.50 closes in 0.10 steps, 0.20 sits between them. */
const STEP_CASES: readonly StepCase[] = [
  { name: 'steps down one lot step', from: '0.30', button: DECREASE, expected: '0.2' },
  { name: 'stops at the minimum volume', from: '0.10', button: DECREASE, expected: '0.1' },
  { name: 'steps up one lot step', from: '0.20', button: INCREASE, expected: '0.3' },
  { name: 'stops at the position volume', from: '0.50', button: INCREASE, expected: '0.5' },
];

for (const stepCase of STEP_CASES) {
  test(`${stepCase.button} ${stepCase.name}`, () => {
    const stepper = renderStepper(stepCase.from);

    fireEvent.click(screen.getByRole('button', { name: stepCase.button }));

    expect(stepper.emitted).toEqual([stepCase.expected]);
    expect(stepper.input.value).toBe(stepCase.expected);
  });
}

test('typing into the volume field reports the typed text without snapping it', () => {
  const stepper = renderStepper('0.20');

  fireEvent.change(stepper.input, { target: { value: '0.37' } });

  expect(stepper.emitted).toEqual(['0.37']);
  expect(stepper.input.value).toBe('0.37');
});

interface SnapCase {
  readonly name: string;
  readonly typed: string;
  readonly expected: string;
}

/** Blur outcomes hand-computed from the limits: 0.37 drops to the 0.10 step, `abc` is no number and stays. */
const SNAP_CASES: readonly SnapCase[] = [
  { name: 'snaps the typed text down to the lot step', typed: '0.37', expected: '0.3' },
  { name: 'keeps text that is not a number as typed', typed: 'abc', expected: 'abc' },
];

for (const snapCase of SNAP_CASES) {
  test(`leaving the volume field ${snapCase.name}`, () => {
    const stepper = renderStepper(snapCase.typed);

    blurStepper(stepper.input);

    expect(stepper.emitted[0]).toBe(snapCase.expected);
    expect(stepper.input.value).toBe(snapCase.expected);
  });
}
