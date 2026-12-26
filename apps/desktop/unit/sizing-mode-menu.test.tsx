// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { SizingModeMenu } from '../src/features/order-ticket/sizing/SizingModeMenu';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import { sizingModeMenuItems, type SizingModeMenuItem } from '../src/features/order-ticket/sizing/unitsModeCopy';

/** The radios a USD ticket shows, in menu order: units, the risk amount and the risk percent. */
const MENU_ITEMS = sizingModeMenuItems('USD');

/** The label each USD radio renders, hand-computed from UNITS_MODE_COPY. */
const UNITS_LABEL = 'Units';
const RISK_LABEL = 'Risk, USD';
const PERCENT_LABEL = 'Risk, % equity';

/** The title on the info mark of the risk-amount radio. */
const RISK_INFO_TITLE = 'Volume sized from the risk amount and SL distance';

/** The copy each USD radio renders, hand-computed from UNITS_MODE_COPY: its label and its info mark. */
const MENU_COPY = [
  { label: UNITS_LABEL, infoTitle: 'Manually set volume in lots', infoAria: 'About Units sizing' },
  { label: RISK_LABEL, infoTitle: RISK_INFO_TITLE, infoAria: 'About Risk sizing' },
  {
    label: PERCENT_LABEL,
    infoTitle: 'Volume sized from a percentage of account equity',
    infoAria: 'About percent-of-equity sizing',
  },
];

afterEach(cleanup);

/** One mounted sizing-mode menu: its element, the ref it was given and the modes its radios reported. */
interface MenuRig {
  readonly menu: HTMLElement;
  readonly menuRef: { current: HTMLDivElement | null };
  readonly selected: UnitsMode[];
}

function renderMenu(unitsMode: UnitsMode, items: readonly SizingModeMenuItem[] = MENU_ITEMS): MenuRig {
  const menuRef: { current: HTMLDivElement | null } = { current: null };
  const selected: UnitsMode[] = [];
  render(
    <SizingModeMenu
      menuRef={menuRef}
      items={items}
      unitsMode={unitsMode}
      onSelect={(mode) => {
        selected.push(mode);
      }}
    />,
  );
  return { menu: screen.getByRole('menu', { name: 'Sizing mode' }), menuRef, selected };
}

/** The enabled radio showing a label; a radio renders its label as its only text. */
function radioLabelled(label: string): HTMLElement {
  const radio = screen.getAllByRole('menuitemradio').find((candidate) => candidate.textContent === label);
  if (radio === undefined) {
    throw new Error(`the menu rendered no radio labelled ${label}`);
  }
  return radio;
}

test('each sizing mode renders a radio with its label, its info mark and its selected state', () => {
  const rig = renderMenu('money');
  const radios = screen.getAllByRole('menuitemradio');

  expect(rig.menuRef.current).toBe(rig.menu);
  expect(radios.map((radio) => radio.textContent)).toEqual(MENU_COPY.map((copy) => copy.label));
  expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
  expect(radios.map((radio) => radio.className)).toEqual([
    'ticket-menu-item',
    'ticket-menu-item selected',
    'ticket-menu-item',
  ]);
  MENU_COPY.forEach((copy) => {
    expect(screen.getByTitle(copy.infoTitle).getAttribute('aria-label')).toBe(copy.infoAria);
  });
});

test('clicking a radio selects its sizing mode, in click order', () => {
  const rig = renderMenu('units');

  fireEvent.click(radioLabelled(RISK_LABEL));
  fireEvent.click(radioLabelled(PERCENT_LABEL));

  expect(rig.selected).toEqual(['money', 'equity']);
});

test('clicking a radio info mark explains the mode without selecting it', () => {
  const rig = renderMenu('units');

  fireEvent.click(screen.getByTitle(RISK_INFO_TITLE));

  expect(rig.selected).toEqual([]);
});

/** One arrow press: the label of the radio focused before it (null for none), the key, the label after. */
interface ArrowPress {
  readonly name: string;
  readonly from: string | null;
  readonly key: string;
  readonly to: string;
}

const ARROW_PRESSES: readonly ArrowPress[] = [
  { name: 'ArrowDown steps to the next radio', from: UNITS_LABEL, key: 'ArrowDown', to: RISK_LABEL },
  { name: 'ArrowDown wraps from the last radio', from: PERCENT_LABEL, key: 'ArrowDown', to: UNITS_LABEL },
  { name: 'ArrowDown enters at the first radio', from: null, key: 'ArrowDown', to: UNITS_LABEL },
  { name: 'ArrowUp steps to the previous radio', from: RISK_LABEL, key: 'ArrowUp', to: UNITS_LABEL },
  { name: 'ArrowUp steps back from the last radio', from: PERCENT_LABEL, key: 'ArrowUp', to: RISK_LABEL },
  { name: 'ArrowUp wraps from the first radio', from: UNITS_LABEL, key: 'ArrowUp', to: PERCENT_LABEL },
  { name: 'ArrowUp enters at the last radio', from: null, key: 'ArrowUp', to: PERCENT_LABEL },
];

for (const arrowPress of ARROW_PRESSES) {
  test(`${arrowPress.name} from ${arrowPress.from ?? 'no radio'} and consumes the key`, () => {
    const rig = renderMenu('money');
    if (arrowPress.from !== null) {
      radioLabelled(arrowPress.from).focus();
    }

    // fireEvent reports false once the handler called preventDefault on the keydown.
    expect(fireEvent.keyDown(rig.menu, { key: arrowPress.key })).toBe(false);
    expect(document.activeElement).toBe(radioLabelled(arrowPress.to));
  });
}

/** The keys the menu must leave to the browser: only ArrowDown and ArrowUp move focus. */
const PASSTHROUGH_KEYS: readonly { name: string; key: string }[] = [
  { name: 'Enter', key: 'Enter' },
  { name: 'Tab', key: 'Tab' },
  { name: 'a letter', key: 'a' },
  { name: 'space', key: ' ' },
  { name: 'ArrowLeft', key: 'ArrowLeft' },
  { name: 'an empty key code', key: '' },
];

for (const passthrough of PASSTHROUGH_KEYS) {
  test(`pressing ${passthrough.name} keeps its default action and leaves focus alone`, () => {
    const rig = renderMenu('money');
    radioLabelled(UNITS_LABEL).focus();

    // fireEvent reports true when the handler left the keydown's default action alone.
    expect(fireEvent.keyDown(rig.menu, { key: passthrough.key })).toBe(true);
    expect(document.activeElement).toBe(radioLabelled(UNITS_LABEL));
  });
}

/** One keydown and the window errors it raised, so a handler that throws fails the case here. */
function pressWithErrorTrap(menu: HTMLElement, key: string): { prevented: boolean; errors: unknown[] } {
  const errors: unknown[] = [];
  const record = (event: ErrorEvent) => {
    event.preventDefault();
    errors.push(event.error);
  };
  window.addEventListener('error', record);
  try {
    return { prevented: fireEvent.keyDown(menu, { key }) === false, errors };
  } finally {
    window.removeEventListener('error', record);
  }
}

/** One menu where arrow navigation finds no radio at all to focus. */
interface VacantMenu {
  readonly name: string;
  readonly items: readonly SizingModeMenuItem[];
  readonly refHoldsMenu: boolean;
}

const VACANT_MENUS: readonly VacantMenu[] = [
  { name: 'a menu element missing from the ref', items: MENU_ITEMS, refHoldsMenu: false },
  { name: 'a menu with no radios', items: [], refHoldsMenu: true },
];

for (const vacant of VACANT_MENUS) {
  for (const key of ['ArrowDown', 'ArrowUp']) {
    test(`${key} in ${vacant.name} throws nothing and leaves focus on the page`, () => {
      const rig = renderMenu('money', vacant.items);
      if (!vacant.refHoldsMenu) {
        rig.menuRef.current = null;
      }

      const pressing = pressWithErrorTrap(rig.menu, key);

      expect(pressing.errors).toEqual([]);
      expect(pressing.prevented).toBe(true);
      expect(document.activeElement).toBe(document.body);
    });
  }
}
