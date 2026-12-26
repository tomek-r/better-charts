import { expect, test } from '@playwright/test';

import { offersTextEditing } from '../src/shared/ui/textEditing/textEditingTarget';

// The rule may only ask for typing fields, so the fake closest answers nothing for any other selector.
const EXPECTED_TEXT_EDITING_SELECTOR = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

function isTextEditingSelector(selector: string): boolean {
  return selector === EXPECTED_TEXT_EDITING_SELECTOR;
}

/** Stand-in for a DOM node: a typing field answers closest with itself, anything else with null. */
class FakeElement extends EventTarget {
  constructor(private readonly isEditingField: boolean) {
    super();
  }

  closest(selector: string): FakeElement | null {
    return isTextEditingSelector(selector) && this.isEditingField ? this : null;
  }
}

/** Not an Element, but still answers closest, so the test proves the rule demands a real Element. */
class TargetReportingEditingField extends EventTarget {
  constructor(private readonly editingField: FakeElement) {
    super();
  }

  closest(selector: string): FakeElement | null {
    return isTextEditingSelector(selector) ? this.editingField : null;
  }
}

type OfferCase = {
  name: string;
  target: EventTarget | null;
  expected: boolean;
};

const editingField = new FakeElement(true);
const plainElement = new FakeElement(false);

const offerCases: OfferCase[] = [
  { name: 'typing field', target: editingField, expected: true },
  { name: 'element outside every typing field', target: plainElement, expected: false },
  { name: 'event target that is not an element', target: new EventTarget(), expected: false },
  {
    name: 'non-element target reporting a typing field',
    target: new TargetReportingEditingField(editingField),
    expected: false,
  },
  { name: 'missing target', target: null, expected: false },
];

test.beforeAll(() => {
  // Node has no Element class, so the rule's instanceof check needs this fake to be reachable.
  Object.defineProperty(globalThis, 'Element', { value: FakeElement, configurable: true });
});

test.afterAll(() => {
  Reflect.deleteProperty(globalThis, 'Element');
});

test('offersTextEditing is true only when the event target sits inside a typing field', () => {
  for (const offerCase of offerCases) {
    expect(offersTextEditing(offerCase.target), offerCase.name).toBe(offerCase.expected);
  }
});
