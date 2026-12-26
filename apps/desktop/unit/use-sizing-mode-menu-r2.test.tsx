// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useSizingModeMenu } from '../src/features/order-ticket/sizing/useSizingModeMenu';

type SizingMenu = ReturnType<typeof useSizingModeMenu>;
type SizingModeTrigger = 'label' | 'indicator';
type MenuItemRole = 'menuitemradio' | 'menuitem';

interface MenuItemSpec {
  readonly role: MenuItemRole;
  readonly text: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
}

interface MenuFixture {
  readonly menu: HTMLDivElement;
  readonly labelTrigger: HTMLButtonElement;
  readonly indicatorTrigger: HTMLButtonElement;
  readonly outside: HTMLButtonElement;
  readonly items: readonly HTMLButtonElement[];
}

interface HookHandle {
  readonly result: { readonly current: SizingMenu };
  unmount(): void;
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function createButton(text: string, role?: MenuItemRole): HTMLButtonElement {
  const element = document.createElement('button');
  element.textContent = text;
  if (role !== undefined) {
    element.setAttribute('role', role);
  }
  return element;
}

function buildMenu(specs: readonly MenuItemSpec[]): { menu: HTMLDivElement; items: HTMLButtonElement[] } {
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  const items = specs.map((spec) => {
    const item = createButton(spec.text, spec.role);
    if (spec.checked !== undefined) {
      item.setAttribute('aria-checked', String(spec.checked));
    }
    item.disabled = spec.disabled === true;
    menu.append(item);
    return item;
  });
  return { menu, items };
}

function mountFixture(specs: readonly MenuItemSpec[]): MenuFixture {
  const labelTrigger = createButton('Units');
  const indicatorTrigger = createButton('units');
  const outside = createButton('Outside');
  const { menu, items } = buildMenu(specs);
  document.body.append(labelTrigger, indicatorTrigger, menu, outside);
  return { menu, labelTrigger, indicatorTrigger, outside, items };
}

/** Attaches the elements React would hand the hook's refs in the sizing row. */
function attachRefs(menu: SizingMenu, fixture: MenuFixture): void {
  menu.menuRef.current = fixture.menu;
  menu.labelTriggerRef.current = fixture.labelTrigger;
  menu.indicatorTriggerRef.current = fixture.indicatorTrigger;
}

function renderAttachedMenu(specs: readonly MenuItemSpec[]): { fixture: MenuFixture; hook: HookHandle } {
  const fixture = mountFixture(specs);
  const hook: HookHandle = renderHook(() => useSizingModeMenu());
  attachRefs(hook.result.current, fixture);
  return { fixture, hook };
}

function toggle(menu: SizingMenu, trigger: SizingModeTrigger): void {
  act(() => {
    menu.toggleFrom(trigger);
  });
}

function close(menu: SizingMenu): void {
  act(() => {
    menu.close();
  });
}

function pressMouseDown(target: Element): void {
  act(() => {
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
}

function pressKey(key: string): void {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

const CHECKED_ITEM: readonly MenuItemSpec[] = [{ role: 'menuitemradio', text: 'Units', checked: true }];

test('the menu starts closed and each toggle flips it', () => {
  const { hook } = renderAttachedMenu(CHECKED_ITEM);

  expect(hook.result.current.open).toBe(false);

  toggle(hook.result.current, 'label');
  expect(hook.result.current.open).toBe(true);

  toggle(hook.result.current, 'label');
  expect(hook.result.current.open).toBe(false);
});

test('two toggles in one batch leave the menu closed', () => {
  const { hook } = renderAttachedMenu(CHECKED_ITEM);

  act(() => {
    hook.result.current.toggleFrom('label');
    hook.result.current.toggleFrom('indicator');
  });

  expect(hook.result.current.open).toBe(false);
});

const FOCUS_ON_OPEN_CASES: readonly {
  readonly name: string;
  readonly specs: readonly MenuItemSpec[];
  readonly focusedIndex: number | null;
}[] = [
  {
    name: 'the checked enabled item over an earlier enabled one',
    specs: [
      { role: 'menuitemradio', text: 'Units', checked: false },
      { role: 'menuitemradio', text: 'Money', checked: true },
    ],
    focusedIndex: 1,
  },
  {
    name: 'the first enabled item when the checked one is disabled',
    specs: [
      { role: 'menuitemradio', text: 'Disabled checked', checked: true, disabled: true },
      { role: 'menuitem', text: 'Header' },
      { role: 'menuitemradio', text: 'Units', checked: false },
      { role: 'menuitemradio', text: 'Money', checked: false },
    ],
    focusedIndex: 2,
  },
  {
    name: 'no item when every candidate is disabled or not a radio',
    specs: [
      { role: 'menuitemradio', text: 'Disabled checked', checked: true, disabled: true },
      { role: 'menuitem', text: 'Header' },
    ],
    focusedIndex: null,
  },
];

for (const focusCase of FOCUS_ON_OPEN_CASES) {
  test(`opening focuses ${focusCase.name}`, () => {
    const { fixture, hook } = renderAttachedMenu(focusCase.specs);
    fixture.indicatorTrigger.focus();

    toggle(hook.result.current, 'indicator');

    const expected = focusCase.focusedIndex === null ? fixture.indicatorTrigger : fixture.items[focusCase.focusedIndex];
    expect(document.activeElement).toBe(expected);
  });
}

const FOCUS_RESTORE_CASES: readonly {
  readonly name: string;
  readonly toggles: readonly SizingModeTrigger[];
  readonly focused: 'labelTrigger' | 'indicatorTrigger';
}[] = [
  { name: 'before any toggle', toggles: [], focused: 'labelTrigger' },
  { name: 'after opening from the label', toggles: ['label'], focused: 'labelTrigger' },
  { name: 'after opening from the indicator', toggles: ['indicator'], focused: 'indicatorTrigger' },
  { name: 'after the indicator then the label', toggles: ['indicator', 'label'], focused: 'labelTrigger' },
  { name: 'after the label then the indicator', toggles: ['label', 'indicator'], focused: 'indicatorTrigger' },
];

for (const restoreCase of FOCUS_RESTORE_CASES) {
  test(`close restores focus ${restoreCase.name}`, () => {
    const { fixture, hook } = renderAttachedMenu(CHECKED_ITEM);
    fixture.outside.focus();
    for (const trigger of restoreCase.toggles) {
      toggle(hook.result.current, trigger);
    }

    close(hook.result.current);

    expect(document.activeElement).toBe(
      restoreCase.focused === 'labelTrigger' ? fixture.labelTrigger : fixture.indicatorTrigger,
    );
    expect(hook.result.current.open).toBe(false);
  });
}

test('only Escape closes the open menu and focus returns to the last trigger', () => {
  const { fixture, hook } = renderAttachedMenu(CHECKED_ITEM);
  toggle(hook.result.current, 'indicator');
  fixture.outside.focus();

  pressKey('Enter');
  expect(hook.result.current.open).toBe(true);
  expect(document.activeElement).toBe(fixture.outside);

  pressKey('Escape');
  expect(hook.result.current.open).toBe(false);
  expect(document.activeElement).toBe(fixture.indicatorTrigger);
});

const POINTER_CASES: readonly {
  readonly name: string;
  readonly target: (fixture: MenuFixture) => Element;
  readonly staysOpen: boolean;
}[] = [
  { name: 'a menu item', target: (fixture) => fixture.items[0], staysOpen: true },
  { name: 'the menu itself', target: (fixture) => fixture.menu, staysOpen: true },
  { name: 'the label trigger', target: (fixture) => fixture.labelTrigger, staysOpen: true },
  { name: 'the indicator trigger', target: (fixture) => fixture.indicatorTrigger, staysOpen: true },
  { name: 'an unrelated element', target: (fixture) => fixture.outside, staysOpen: false },
];

for (const pointerCase of POINTER_CASES) {
  test(`mousedown on ${pointerCase.name}`, () => {
    const outcome = pointerCase.staysOpen ? 'keeps the menu open' : 'closes the menu';
    const { fixture, hook } = renderAttachedMenu(CHECKED_ITEM);
    toggle(hook.result.current, 'label');

    pressMouseDown(pointerCase.target(fixture));

    expect(hook.result.current.open, outcome).toBe(pointerCase.staysOpen);
  });
}

test('while closed neither Escape nor an outside press is observed', () => {
  const { fixture, hook } = renderAttachedMenu(CHECKED_ITEM);
  fixture.outside.focus();

  pressKey('Escape');
  pressMouseDown(fixture.menu);

  expect(hook.result.current.open).toBe(false);
  expect(document.activeElement).toBe(fixture.outside);
});

test('unattached refs are tolerated on open, Escape and an outside press', () => {
  const hook: HookHandle = renderHook(() => useSizingModeMenu());

  toggle(hook.result.current, 'indicator');
  expect(hook.result.current.open).toBe(true);

  pressKey('Escape');
  expect(hook.result.current.open).toBe(false);

  toggle(hook.result.current, 'indicator');
  pressMouseDown(document.body);
  expect(hook.result.current.open).toBe(false);
});

test('unmounting with the menu open removes both document listeners', () => {
  const { fixture, hook } = renderAttachedMenu(CHECKED_ITEM);
  toggle(hook.result.current, 'indicator');
  fixture.outside.focus();

  hook.unmount();

  pressKey('Escape');
  pressMouseDown(fixture.outside);
  expect(document.activeElement).toBe(fixture.outside);
});
