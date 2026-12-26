// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ToggleCommandButton, type ToggleCommandLabels } from '../src/shared/ui/button/ToggleCommandButton';

/** The two faces the toggle names. */
const LABELS: ToggleCommandLabels = { off: 'Show risk panel', on: 'Hide risk panel' };
const OFF_ICON = <span>eye</span>;
const ON_ICON = <span>eye-off</span>;

/** One face of the toggle: the command it names, the icon it shows and the state it reports. */
interface Face {
  readonly pressed: boolean;
  readonly label: string;
  readonly icon: string;
  readonly ariaPressed: 'true' | 'false';
}

const FACES: readonly Face[] = [
  { pressed: false, label: 'Show risk panel', icon: 'eye', ariaPressed: 'false' },
  { pressed: true, label: 'Hide risk panel', icon: 'eye-off', ariaPressed: 'true' },
];

afterEach(cleanup);

for (const face of FACES) {
  test(`pressed ${face.pressed} names "${face.label}" and shows ${face.icon}`, () => {
    render(<ToggleCommandButton labels={LABELS} offIcon={OFF_ICON} onIcon={ON_ICON} pressed={face.pressed} />);

    const button = screen.getByRole('button');

    expect(button.getAttribute('aria-label')).toBe(face.label);
    expect(button.getAttribute('title')).toBe(face.label);
    expect(button.getAttribute('aria-pressed')).toBe(face.ariaPressed);
    expect(button.textContent).toBe(face.icon);
  });
}

test('the toggle hands every prop it does not own to the rendered command button', () => {
  const onClick = vi.fn<() => void>();

  render(
    <ToggleCommandButton
      labels={LABELS}
      offIcon={OFF_ICON}
      onIcon={ON_ICON}
      pressed
      className="command-button command-button--toggle"
      tabIndex={-1}
      onClick={onClick}
    />,
  );

  const button = screen.getByRole('button', { name: 'Hide risk panel' });

  expect(button.className).toBe('command-button command-button--toggle');
  expect(button.tabIndex).toBe(-1);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});
