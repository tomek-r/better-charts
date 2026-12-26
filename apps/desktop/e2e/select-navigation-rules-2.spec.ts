import { expect, test } from '@playwright/test';

import type { SelectOption } from '../src/shared/ui/select/selectOption';
import { initialOptionIndex, movedOptionIndex, typedOptionIndex } from '../src/shared/ui/select/selectNavigation';

type NavigationCase = {
  name: string;
  key: string;
  activeIndex: number;
  options: readonly SelectOption[];
  expected: number | undefined;
};

type TypedCase = {
  name: string;
  character: string;
  activeIndex: number;
  options: readonly SelectOption[];
  expected: number | undefined;
};

type InitialCase = {
  name: string;
  options: readonly SelectOption[];
  value: string;
  expected: number;
};

/** A choice a user can pick, with `disabled` left out as the stored choices do. */
function openChoice(value: string, label: string): SelectOption {
  return { value, label };
}

/** A choice the arrows, Home, End and typing all step over. */
function closedChoice(value: string, label: string): SelectOption {
  return { value, label, disabled: true };
}

const apple = openChoice('a', 'Apple');
const banana = openChoice('b', 'Banana');
const cherry = openChoice('c', 'Cherry');
const fig = openChoice('f', 'Fig');
const apricot = openChoice('ap', 'Apricot');
const avocado = openChoice('av', 'Avocado');
const beta = openChoice('be', 'Beta');
const closedApple = closedChoice('a', 'Apple');
const closedBanana = closedChoice('b', 'Banana');
const closedCherry = closedChoice('c', 'Cherry');
const closedApricot = closedChoice('ap', 'Apricot');

/** A choice that states it can be picked instead of leaving `disabled` out. */
const explicitlyOpen: SelectOption = { value: 'el', label: 'Elderberry', disabled: false };

/** A choice whose value stands for whatever the user already stored. */
const anyValue: SelectOption = { value: '', label: 'Any' };

const threeOpen: readonly SelectOption[] = [apple, banana, cherry];
const twoOpen: readonly SelectOption[] = [apple, banana];
const allClosed: readonly SelectOption[] = [closedApple, closedBanana];
const leadingClosed: readonly SelectOption[] = [closedApple, banana, cherry];
const middleClosed: readonly SelectOption[] = [apple, closedBanana, cherry];
const trailingClosed: readonly SelectOption[] = [apple, banana, closedCherry];
const openThenClosed: readonly SelectOption[] = [apple, closedBanana];
const closedThenOpen: readonly SelectOption[] = [closedApple, banana];
const enabledThenClosed: readonly SelectOption[] = [explicitlyOpen, closedBanana];
const closedThenEnabled: readonly SelectOption[] = [closedApple, explicitlyOpen];
const closedPairFirst: readonly SelectOption[] = [closedApple, closedBanana, cherry];
const twoOpenMatches: readonly SelectOption[] = [apricot, avocado, cherry];
const openClosedOpen: readonly SelectOption[] = [fig, closedApricot, cherry];

const navigationCases: NavigationCase[] = [
  { name: 'Home, all choices open', key: 'Home', activeIndex: 1, options: threeOpen, expected: 0 },
  { name: 'Home over leading closed', key: 'Home', activeIndex: 2, options: leadingClosed, expected: 1 },
  { name: 'Home over every choice closed', key: 'Home', activeIndex: 1, options: allClosed, expected: undefined },
  { name: 'Home with no choices', key: 'Home', activeIndex: 0, options: [], expected: undefined },
  { name: 'Home without a disabled flag', key: 'Home', activeIndex: 1, options: openThenClosed, expected: 0 },
  { name: 'Home with an enabled choice', key: 'Home', activeIndex: 1, options: enabledThenClosed, expected: 0 },
  { name: 'End, all choices open', key: 'End', activeIndex: 0, options: threeOpen, expected: 2 },
  { name: 'End over trailing closed', key: 'End', activeIndex: 0, options: trailingClosed, expected: 1 },
  { name: 'End stopping at the first choice', key: 'End', activeIndex: 1, options: openThenClosed, expected: 0 },
  { name: 'End over every choice closed', key: 'End', activeIndex: 0, options: allClosed, expected: undefined },
  { name: 'End with no choices', key: 'End', activeIndex: 1, options: [], expected: undefined },
  { name: 'End with an enabled choice', key: 'End', activeIndex: 0, options: closedThenEnabled, expected: 1 },
  { name: 'ArrowDown to the next choice', key: 'ArrowDown', activeIndex: 0, options: threeOpen, expected: 1 },
  { name: 'ArrowUp to the previous choice', key: 'ArrowUp', activeIndex: 2, options: threeOpen, expected: 1 },
  { name: 'ArrowDown over a closed choice', key: 'ArrowDown', activeIndex: 0, options: middleClosed, expected: 2 },
  { name: 'ArrowUp over a closed choice', key: 'ArrowUp', activeIndex: 2, options: middleClosed, expected: 0 },
  { name: 'ArrowDown past the last choice', key: 'ArrowDown', activeIndex: 1, options: twoOpen, expected: undefined },
  { name: 'ArrowUp to the first choice', key: 'ArrowUp', activeIndex: 1, options: twoOpen, expected: 0 },
  { name: 'ArrowUp before the first choice', key: 'ArrowUp', activeIndex: 0, options: twoOpen, expected: undefined },
  { name: 'ArrowDown into closed', key: 'ArrowDown', activeIndex: 0, options: openThenClosed, expected: undefined },
  { name: 'ArrowUp into closed', key: 'ArrowUp', activeIndex: 1, options: closedThenOpen, expected: undefined },
  { name: 'ArrowDown with no choices', key: 'ArrowDown', activeIndex: 0, options: [], expected: undefined },
  { name: 'a key that steps nowhere', key: 'Enter', activeIndex: 0, options: threeOpen, expected: undefined },
  { name: 'a lower-case home key', key: 'home', activeIndex: 1, options: threeOpen, expected: undefined },
  { name: 'a lower-case end key', key: 'end', activeIndex: 0, options: threeOpen, expected: undefined },
  { name: 'the empty key', key: '', activeIndex: 0, options: threeOpen, expected: undefined },
];

const typedCases: TypedCase[] = [
  { name: 'the next matching label', character: 'b', activeIndex: 0, options: [fig, banana], expected: 1 },
  { name: 'an upper-case character', character: 'B', activeIndex: 0, options: [fig, banana], expected: 1 },
  { name: 'the only choice', character: 'a', activeIndex: 0, options: [apple], expected: 0 },
  { name: 'a match after the end', character: 'a', activeIndex: 0, options: [apple, banana], expected: 0 },
  { name: 'a match after a miss', character: 'a', activeIndex: 0, options: [apple, fig, apricot], expected: 2 },
  { name: 'two matches ahead', character: 'a', activeIndex: 2, options: twoOpenMatches, expected: 0 },
  { name: 'a closed match first', character: 'a', activeIndex: 1, options: closedThenOpen, expected: undefined },
  { name: 'a closed mismatch', character: 'a', activeIndex: 0, options: openClosedOpen, expected: undefined },
  { name: 'the start of a label', character: 'b', activeIndex: 0, options: [fig, beta], expected: 1 },
  { name: 'no matching label', character: 'z', activeIndex: 0, options: [apple, banana], expected: undefined },
  { name: 'no choices at all', character: 'a', activeIndex: 0, options: [], expected: undefined },
];

const initialCases: InitialCase[] = [
  { name: 'the chosen choice', options: threeOpen, value: 'b', expected: 1 },
  { name: 'a chosen closed choice', options: closedThenOpen, value: 'a', expected: 0 },
  { name: 'a value that is not listed', options: leadingClosed, value: 'z', expected: 1 },
  { name: 'a fallback past closed ones', options: closedPairFirst, value: 'z', expected: 2 },
  { name: 'a fallback with all closed', options: allClosed, value: 'z', expected: 0 },
  { name: 'an empty stored value', options: [anyValue, banana], value: '', expected: 0 },
];

test('movedOptionIndex moves the highlight for arrows, Home and End only', () => {
  for (const { name, key, activeIndex, options, expected } of navigationCases) {
    expect(movedOptionIndex(key, activeIndex, options), name).toBe(expected);
  }
});

test('typedOptionIndex finds the next open choice whose label starts with the character', () => {
  for (const { name, character, activeIndex, options, expected } of typedCases) {
    expect(typedOptionIndex(character, activeIndex, options), name).toBe(expected);
  }
});

test('initialOptionIndex highlights the chosen choice, else the first open one', () => {
  for (const { name, options, value, expected } of initialCases) {
    expect(initialOptionIndex(options, value), name).toBe(expected);
  }
});
