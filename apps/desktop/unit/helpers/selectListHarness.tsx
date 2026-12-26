import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { type Mock, vi } from 'vitest';
import { SelectList, type SelectOption } from '../../src/shared/ui/select/SelectList';

/** What a select list is given: its choices and the value it shows as chosen. */
export interface SelectListChoices {
  readonly options: readonly SelectOption[];
  readonly value: string;
}

/** One mounted list: its element and its anchor, the callbacks it ran, and ways to change it or drop it. */
export interface SelectListRig {
  readonly list: HTMLElement;
  readonly anchor: HTMLElement;
  readonly onChoose: Mock<(value: string) => void>;
  readonly onClose: Mock<(returnFocus: boolean) => void>;
  /** Re-renders the list with the given props changed; the others stay as they were. */
  rerender(next: Partial<SelectListChoices>): void;
  unmount(): void;
}

/** The page calls a list makes that have nothing to do under jsdom, so they are answered with nothing. */
export const doNothing = (): void => undefined;

/** jsdom lays nothing out and watches no size, which the placement's size observer gets along without. */
class UnlaidOutPage implements ResizeObserver {
  observe = doNothing;
  unobserve = doNothing;
  disconnect = doNothing;
}

/** The errors the page reported while one case ran; a clean focus hand-over reports none. */
const pageErrors: ErrorEvent[] = [];

function recordPageError(event: ErrorEvent): void {
  pageErrors.push(event);
}

/** The page errors reported since the case began. */
export function reportedPageErrors(): readonly ErrorEvent[] {
  return pageErrors;
}

/** Stubs the page a list is portalled to and starts recording its errors; a case calls it before it runs. */
export function setUpSelectListPage(): void {
  pageErrors.length = 0;
  vi.stubGlobal('ResizeObserver', UnlaidOutPage);
  // Nothing is laid out, so the next-frame repaint the placement may cancel has no frame to cancel.
  vi.stubGlobal('cancelAnimationFrame', doNothing);
  window.addEventListener('error', recordPageError);
}

/** Unmounts what the case mounted and restores the page after it. */
export function tearDownSelectListPage(): void {
  cleanup();
  window.removeEventListener('error', recordPageError);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

/** Mounts a list beside the button that names it, in the page the list is portalled to. */
export function mountSelectList(initial: SelectListChoices): SelectListRig {
  const onChoose = vi.fn<(value: string) => void>();
  const onClose = vi.fn<(returnFocus: boolean) => void>();
  const anchorRef = createRef<HTMLButtonElement>();
  const draw = (choices: SelectListChoices) => (
    <>
      <button ref={anchorRef} id="side-button" type="button">
        Side
      </button>
      <SelectList
        id="side"
        buttonId="side-button"
        options={choices.options}
        value={choices.value}
        anchorRef={anchorRef}
        onChoose={onChoose}
        onClose={onClose}
      />
    </>
  );
  let current = initial;
  const view = render(draw(current));
  return {
    list: screen.getByRole('listbox'),
    anchor: screen.getByRole('button'),
    onChoose,
    onClose,
    rerender(next) {
      current = { ...current, ...next };
      view.rerender(draw(current));
    },
    unmount: () => view.unmount(),
  };
}
