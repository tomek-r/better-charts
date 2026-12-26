// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { UnitsSizingRow } from '../src/features/order-ticket/sizing/UnitsSizingRow';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';

/** One of the menu's two triggers: the button that opens it and the mode a pick from it applies. */
interface TriggerCase {
  readonly name: string;
  readonly buttonName: string;
  /** The menu item this case presses, as the USD account labels it. */
  readonly pick: string;
  readonly picked: UnitsMode;
}

const LABEL_TRIGGER: TriggerCase = {
  name: 'the row label',
  buttonName: 'Units',
  pick: 'Risk, USD',
  picked: 'money',
};

const INDICATOR_TRIGGER: TriggerCase = {
  name: 'the in-field indicator',
  buttonName: 'Sizing mode',
  pick: 'Risk, % equity',
  picked: 'equity',
};

const TRIGGERS: readonly TriggerCase[] = [LABEL_TRIGGER, INDICATOR_TRIGGER];

afterEach(cleanup);

/** Renders the row in the ticket's manual units mode and hands back its sizing-mode callback. */
function renderUnitsRow(): Mock<(mode: UnitsMode) => void> {
  const applyUnitsMode = vi.fn<(mode: UnitsMode) => void>();
  render(
    <UnitsSizingRow
      instrument={undefined}
      unitsMode="units"
      orderVolume="0.50"
      riskAmount="100.00"
      setOrderVolume={() => undefined}
      setVolumeManual={() => undefined}
      setRiskAmount={() => undefined}
      applyUnitsMode={applyUnitsMode}
      currency="USD"
      unitsAutoMode={{ current: 'equity' }}
    />,
  );
  return applyUnitsMode;
}

/** The menu trigger button a case presses, found by the name it answers to. */
function triggerOf(triggerCase: TriggerCase): HTMLElement {
  return screen.getByRole('button', { name: triggerCase.buttonName });
}

for (const triggerCase of TRIGGERS) {
  test(`a pick from the menu ${triggerCase.name} opened applies that mode and refocuses the trigger`, () => {
    const applyUnitsMode = renderUnitsRow();
    const trigger = triggerOf(triggerCase);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${triggerCase.pick}`) }));

    expect(applyUnitsMode).toHaveBeenCalledTimes(1);
    expect(applyUnitsMode).toHaveBeenCalledWith(triggerCase.picked);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test(`Escape shuts the menu ${triggerCase.name} opened and refocuses the trigger`, () => {
    const applyUnitsMode = renderUnitsRow();
    const trigger = triggerOf(triggerCase);
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(applyUnitsMode).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });
}

test('pressing the row label a second time shuts the menu it opened and reports no mode', () => {
  const applyUnitsMode = renderUnitsRow();
  const label = triggerOf(LABEL_TRIGGER);
  fireEvent.click(label);
  expect(screen.queryByRole('menu')).not.toBeNull();

  fireEvent.click(label);

  expect(screen.queryByRole('menu')).toBeNull();
  expect(label.getAttribute('aria-expanded')).toBe('false');
  expect(applyUnitsMode).not.toHaveBeenCalled();
});

test('the indicator pressed while the row label holds the menu open shuts it too', () => {
  const applyUnitsMode = renderUnitsRow();
  fireEvent.click(triggerOf(LABEL_TRIGGER));
  fireEvent.click(triggerOf(INDICATOR_TRIGGER));

  expect(screen.queryByRole('menu')).toBeNull();
  expect(applyUnitsMode).not.toHaveBeenCalled();
});

test('a press on the menu itself leaves it open', () => {
  renderUnitsRow();
  fireEvent.click(triggerOf(LABEL_TRIGGER));

  fireEvent.mouseDown(screen.getByRole('menu'));

  expect(screen.getByRole('menu')).not.toBeNull();
});

test('a press outside the row shuts the open menu and refocuses no trigger', () => {
  const applyUnitsMode = renderUnitsRow();
  const indicator = triggerOf(INDICATOR_TRIGGER);
  fireEvent.click(indicator);

  fireEvent.mouseDown(document.body);

  expect(screen.queryByRole('menu')).toBeNull();
  expect(applyUnitsMode).not.toHaveBeenCalled();
  expect(document.activeElement).not.toBe(indicator);
});
