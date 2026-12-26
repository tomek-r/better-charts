// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  dialogOrMenuOwnsKeyboard,
  popupOwnsKeyboard,
  toolFlyoutOpen,
} from '../src/shared/ui/popup/popupKeyboardOwnership';

/** The three elements that can own the keyboard: the popup surface, a modal dialog and the rail's tool flyout. */
type KeyboardOwner = 'popup' | 'dialog' | 'flyout';

/** How one owner marks its element in the page: the popup and the flyout by class, the dialog by attribute. */
const OWNER_MARKS: Record<KeyboardOwner, (element: HTMLElement) => void> = {
  popup: (element) => {
    element.classList.add('popup-surface');
  },
  dialog: (element) => {
    element.setAttribute('data-modal-dialog', '');
  },
  flyout: (element) => {
    element.classList.add('tool-flyout');
  },
};

interface OwnerPage {
  readonly name: string;
  /** The owners whose elements the page holds. */
  readonly open: readonly KeyboardOwner[];
  readonly popupOwns: boolean;
  readonly dialogOrMenuOwns: boolean;
  readonly flyoutOpen: boolean;
}

/** What each guard reports when only the named owners are on the page. */
const OWNER_PAGES: readonly OwnerPage[] = [
  { name: 'no owner on the page', open: [], popupOwns: false, dialogOrMenuOwns: false, flyoutOpen: false },
  { name: 'only the popup surface', open: ['popup'], popupOwns: true, dialogOrMenuOwns: true, flyoutOpen: false },
  { name: 'only the modal dialog', open: ['dialog'], popupOwns: false, dialogOrMenuOwns: true, flyoutOpen: false },
  { name: 'only the tool flyout', open: ['flyout'], popupOwns: false, dialogOrMenuOwns: true, flyoutOpen: true },
];

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** Puts the elements of the named owners on the page, the way the popup, the dialog and the flyout render them. */
function mountOwners(owners: readonly KeyboardOwner[]): void {
  for (const owner of owners) {
    const element = document.createElement('div');
    OWNER_MARKS[owner](element);
    document.body.append(element);
  }
}

for (const page of OWNER_PAGES) {
  test(`the guards report the keyboard owners with ${page.name}`, () => {
    mountOwners(page.open);

    expect(popupOwnsKeyboard()).toBe(page.popupOwns);
    expect(dialogOrMenuOwnsKeyboard()).toBe(page.dialogOrMenuOwns);
    expect(toolFlyoutOpen()).toBe(page.flyoutOpen);
  });
}
