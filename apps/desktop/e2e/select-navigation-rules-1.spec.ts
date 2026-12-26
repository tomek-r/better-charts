import { expect, test } from '@playwright/test';

import { initialOptionIndex, movedOptionIndex, typedOptionIndex } from '../src/shared/ui/select/selectNavigation';
import type { SelectOption } from '../src/shared/ui/select/selectOption';

function openOption(value: string, label = value): SelectOption {
  return { value, label };
}

function closedOption(value: string, label = value): SelectOption {
  return { value, label, disabled: true };
}

type MoveCase = {
  name: string;
  key: string;
  activeIndex: number;
  options: readonly SelectOption[];
  expected: number | undefined;
};

const moveCases: readonly MoveCase[] = [
  {
    name: 'Home picks the first open choice',
    key: 'Home',
    activeIndex: 2,
    options: [openOption('a'), openOption('b')],
    expected: 0,
  },
  {
    name: 'Home steps over a closed first choice',
    key: 'Home',
    activeIndex: 0,
    options: [closedOption('a'), openOption('b')],
    expected: 1,
  },
  {
    name: 'Home treats a choice with disabled false as open',
    key: 'Home',
    activeIndex: 0,
    options: [{ value: 'a', label: 'A', disabled: false }],
    expected: 0,
  },
  {
    name: 'Home reports no choice when every choice is closed',
    key: 'Home',
    activeIndex: 0,
    options: [closedOption('a'), closedOption('b')],
    expected: undefined,
  },
  {
    name: 'Home reports no choice for an empty list',
    key: 'Home',
    activeIndex: 0,
    options: [],
    expected: undefined,
  },
  {
    name: 'End picks the last open choice',
    key: 'End',
    activeIndex: 0,
    options: [openOption('a'), openOption('b')],
    expected: 1,
  },
  {
    name: 'End steps over a closed last choice',
    key: 'End',
    activeIndex: 2,
    options: [openOption('a'), closedOption('b')],
    expected: 0,
  },
  {
    name: 'End picks the only open choice at the start',
    key: 'End',
    activeIndex: 1,
    options: [openOption('a')],
    expected: 0,
  },
  {
    name: 'End reports no choice when every choice is closed',
    key: 'End',
    activeIndex: 0,
    options: [closedOption('a'), closedOption('b')],
    expected: undefined,
  },
  {
    name: 'End reports no choice for an empty list',
    key: 'End',
    activeIndex: 0,
    options: [],
    expected: undefined,
  },
  {
    name: 'ArrowDown moves to the next open choice',
    key: 'ArrowDown',
    activeIndex: 0,
    options: [openOption('a'), openOption('b')],
    expected: 1,
  },
  {
    name: 'ArrowUp moves to the previous open choice',
    key: 'ArrowUp',
    activeIndex: 1,
    options: [openOption('a'), openOption('b')],
    expected: 0,
  },
  {
    name: 'ArrowDown steps over a closed middle choice',
    key: 'ArrowDown',
    activeIndex: 0,
    options: [openOption('a'), closedOption('b'), openOption('c')],
    expected: 2,
  },
  {
    name: 'ArrowDown steps over two closed choices',
    key: 'ArrowDown',
    activeIndex: 0,
    options: [openOption('a'), closedOption('b'), closedOption('c'), openOption('d')],
    expected: 3,
  },
  {
    name: 'ArrowUp steps over a closed middle choice',
    key: 'ArrowUp',
    activeIndex: 2,
    options: [openOption('a'), closedOption('b'), openOption('c')],
    expected: 0,
  },
  {
    name: 'ArrowDown does not wrap past the last choice',
    key: 'ArrowDown',
    activeIndex: 1,
    options: [openOption('a'), openOption('b')],
    expected: undefined,
  },
  {
    name: 'ArrowUp does not wrap past the first choice',
    key: 'ArrowUp',
    activeIndex: 0,
    options: [openOption('a'), openOption('b')],
    expected: undefined,
  },
  {
    name: 'ArrowDown reports no choice when the rest are closed',
    key: 'ArrowDown',
    activeIndex: 0,
    options: [openOption('a'), closedOption('b'), closedOption('c')],
    expected: undefined,
  },
  {
    name: 'ArrowDown reports no choice for an empty list',
    key: 'ArrowDown',
    activeIndex: 0,
    options: [],
    expected: undefined,
  },
  {
    name: 'an unknown key moves nowhere',
    key: 'q',
    activeIndex: 0,
    options: [openOption('a'), openOption('b'), openOption('c')],
    expected: undefined,
  },
];

type TypedCase = {
  name: string;
  character: string;
  activeIndex: number;
  options: readonly SelectOption[];
  expected: number | undefined;
};

const typedCases: readonly TypedCase[] = [
  {
    name: 'typing a lowercase letter finds a matching open label',
    character: 'b',
    activeIndex: 0,
    options: [openOption('a', 'Alpha'), openOption('b', 'Beta')],
    expected: 1,
  },
  {
    name: 'typing an uppercase letter folds it to lowercase',
    character: 'B',
    activeIndex: 0,
    options: [openOption('a', 'Alpha'), openOption('b', 'Beta')],
    expected: 1,
  },
  {
    name: 'typing wraps round to the highlighted matching choice',
    character: 'a',
    activeIndex: 0,
    options: [openOption('a', 'Alpha'), openOption('b', 'Beta')],
    expected: 0,
  },
  {
    name: 'typing wraps across the list to a highlighted match',
    character: 'b',
    activeIndex: 1,
    options: [openOption('a', 'Alpha'), openOption('b', 'Beta'), openOption('c', 'Gamma')],
    expected: 1,
  },
  {
    name: 'typing skips a closed matching label',
    character: 'a',
    activeIndex: 0,
    options: [openOption('b', 'Beta'), closedOption('a', 'Alpha')],
    expected: undefined,
  },
  {
    name: 'typing finds a matching label past a closed one',
    character: 'a',
    activeIndex: 0,
    options: [openOption('b', 'Beta'), closedOption('a', 'Alpha'), openOption('aa', 'Alpha Two')],
    expected: 2,
  },
  {
    name: 'typing reports no match when no label starts with the character',
    character: 'z',
    activeIndex: 0,
    options: [openOption('a', 'Alpha'), openOption('b', 'Beta')],
    expected: undefined,
  },
];

type InitialCase = {
  name: string;
  options: readonly SelectOption[];
  value: string;
  expected: number;
};

const initialCases: readonly InitialCase[] = [
  {
    name: 'picks the chosen open choice',
    options: [openOption('a'), openOption('b')],
    value: 'b',
    expected: 1,
  },
  {
    name: 'picks the chosen closed choice',
    options: [closedOption('a'), openOption('b')],
    value: 'a',
    expected: 0,
  },
  {
    name: 'falls back to the first open choice',
    options: [closedOption('a'), openOption('b')],
    value: 'missing',
    expected: 1,
  },
  {
    name: 'falls back to zero when every choice is closed',
    options: [closedOption('a'), closedOption('b')],
    value: 'missing',
    expected: 0,
  },
  {
    name: 'falls back to zero for an empty list',
    options: [],
    value: 'missing',
    expected: 0,
  },
];

test('movedOptionIndex resolves Home, End and arrow keys over open choices', () => {
  for (const moveCase of moveCases) {
    expect(movedOptionIndex(moveCase.key, moveCase.activeIndex, moveCase.options), moveCase.name).toBe(
      moveCase.expected,
    );
  }
});

test('typedOptionIndex finds the next matching open label with wraparound', () => {
  for (const typedCase of typedCases) {
    expect(typedOptionIndex(typedCase.character, typedCase.activeIndex, typedCase.options), typedCase.name).toBe(
      typedCase.expected,
    );
  }
});

test('initialOptionIndex highlights the chosen value or the first open choice', () => {
  for (const initialCase of initialCases) {
    expect(initialOptionIndex(initialCase.options, initialCase.value), initialCase.name).toBe(initialCase.expected);
  }
});
