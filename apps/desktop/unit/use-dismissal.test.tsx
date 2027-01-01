// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { useEscapeDismissal, useOutsidePointerDismissal } from '../src/shared/ui/popup/useDismissal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A page with one pressable button, so each key a case sends bubbles up to the Escape hook's listener. */
function EscapePage({ dismiss }: { dismiss: (() => void) | null }) {
  useEscapeDismissal(dismiss);
  return <button type="button">page</button>;
}

/** A page with a popup the pointer hook watches, a button inside the popup and another beside it. */
function PopupPage({ dismiss }: { dismiss: () => void }) {
  const popupRef = useRef<HTMLDivElement>(null);
  useOutsidePointerDismissal(popupRef, dismiss);
  return (
    <>
      <div ref={popupRef}>
        <button type="button">inside</button>
      </div>
      <button type="button">outside</button>
    </>
  );
}

/** The ref of a popup that is not on the page: a press falls inside no element at all. */
const NO_ELEMENT: RefObject<HTMLElement | null> = { current: null };

/** A page whose pointer hook watches a ref holding no element, with a button for a press to land on. */
function EmptyRefPage({ dismiss }: { dismiss: () => void }) {
  useOutsidePointerDismissal(NO_ELEMENT, dismiss);
  return <button type="button">anywhere</button>;
}

/** A page with two popups; the pointer hook watches the first or the second, so a case can swap its ref. */
function PopupPair({ watchFirst, dismiss }: { watchFirst: boolean; dismiss: () => void }) {
  const firstRef = useRef<HTMLDivElement>(null);
  const secondRef = useRef<HTMLDivElement>(null);
  useOutsidePointerDismissal(watchFirst ? firstRef : secondRef, dismiss);
  return (
    <>
      <div ref={firstRef}>
        <button type="button">first</button>
      </div>
      <div ref={secondRef}>
        <button type="button">second</button>
      </div>
    </>
  );
}

/** What one mounted dismissal watch answers, so both hooks run through the same unmount and callback cases. */
interface DismissWatch {
  /** Sends the event the hook listens for. */
  fire(): void;
  /** Re-renders the page with another callback, keeping the hook mounted. */
  handOver(next: () => void): void;
  /** Takes the page down again. */
  unmount(): void;
}

/** Each watch fires its event on the body, the page around the popup, which outlives the popup's unmount. */
const WATCHES: readonly { name: string; mount(onDismiss: () => void): DismissWatch }[] = [
  {
    name: 'the Escape key',
    mount(onDismiss) {
      const mounted = render(<EscapePage dismiss={onDismiss} />);
      return {
        fire: () => fireEvent.keyDown(document.body, { key: 'Escape' }),
        handOver: (next) => mounted.rerender(<EscapePage dismiss={next} />),
        unmount: mounted.unmount,
      };
    },
  },
  {
    name: 'a pointer press outside the popup',
    mount(onDismiss) {
      const mounted = render(<PopupPage dismiss={onDismiss} />);
      return {
        fire: () => fireEvent.pointerDown(document.body),
        handOver: (next) => mounted.rerender(<PopupPage dismiss={next} />),
        unmount: mounted.unmount,
      };
    },
  },
];

/** The keys a case sends: Escape alone dismisses, and only under that exact name. */
const KEY_CASES: readonly { name: string; key: string; dismisses: boolean }[] = [
  { name: 'Escape dismisses the popup', key: 'Escape', dismisses: true },
  { name: 'Esc leaves the popup open', key: 'Esc', dismisses: false },
  { name: 'an empty key leaves the popup open', key: '', dismisses: false },
];

/** The presses a case sends: one beside the popup, one on the button inside it. */
const PRESS_CASES: readonly { name: string; targetLabel: string; dismisses: boolean }[] = [
  { name: 'a pointer press outside the popup dismisses it', targetLabel: 'outside', dismisses: true },
  { name: 'a pointer press inside the popup leaves it open', targetLabel: 'inside', dismisses: false },
];

for (const keyCase of KEY_CASES) {
  test(keyCase.name, () => {
    const onDismiss = vi.fn<() => void>();
    render(<EscapePage dismiss={onDismiss} />);

    fireEvent.keyDown(screen.getByRole('button', { name: 'page' }), { key: keyCase.key });

    expect(onDismiss).toHaveBeenCalledTimes(keyCase.dismisses ? 1 : 0);
  });
}

test('Escape marks the press as handled', () => {
  render(<EscapePage dismiss={vi.fn<() => void>()} />);
  const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

  document.body.dispatchEvent(press);

  expect(press.defaultPrevented).toBe(true);
});

test('another key leaves the press unhandled', () => {
  render(<EscapePage dismiss={vi.fn<() => void>()} />);
  const press = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

  document.body.dispatchEvent(press);

  expect(press.defaultPrevented).toBe(false);
});

test('a null dismissal adds no keydown listener to the document', () => {
  const addListener = vi.spyOn(document, 'addEventListener');

  render(<EscapePage dismiss={null} />);

  expect(addListener.mock.calls.some(([type]) => type === 'keydown')).toBe(false);
});

for (const pressCase of PRESS_CASES) {
  test(pressCase.name, () => {
    const onDismiss = vi.fn<() => void>();
    render(<PopupPage dismiss={onDismiss} />);

    fireEvent.pointerDown(screen.getByRole('button', { name: pressCase.targetLabel }));

    expect(onDismiss).toHaveBeenCalledTimes(pressCase.dismisses ? 1 : 0);
  });
}

for (const watch of WATCHES) {
  test(`${watch.name} dismisses until the page unmounts`, () => {
    const onDismiss = vi.fn<() => void>();
    const mounted = watch.mount(onDismiss);

    mounted.fire();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    mounted.unmount();
    mounted.fire();

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test(`${watch.name} reaches the callback the latest render handed in`, () => {
    const earlier = vi.fn<() => void>();
    const latest = vi.fn<() => void>();
    const mounted = watch.mount(earlier);

    mounted.handOver(latest);
    mounted.fire();

    expect(earlier).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
}

test('a new ref moves which popup the pointer hook watches', () => {
  const onDismiss = vi.fn<() => void>();
  const { rerender } = render(<PopupPair watchFirst dismiss={onDismiss} />);

  rerender(<PopupPair watchFirst={false} dismiss={onDismiss} />);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'first' }));

  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('a press while the ref holds no element neither dismisses nor throws into the page', () => {
  const onDismiss = vi.fn<() => void>();
  const reportedErrors: string[] = [];
  const recordError = (event: ErrorEvent) => {
    reportedErrors.push(event.message);
  };
  window.addEventListener('error', recordError);

  render(<EmptyRefPage dismiss={onDismiss} />);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'anywhere' }));
  window.removeEventListener('error', recordError);

  expect(reportedErrors).toEqual([]);
  expect(onDismiss).not.toHaveBeenCalled();
});
