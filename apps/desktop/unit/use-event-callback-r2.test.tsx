// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { useEventCallback } from '../src/shared/identity/useEventCallback';

/** The event a handler carries: a number and a label, answered by the committed callback. */
type Handler = (value: number, label: string) => string;

/** The hook under test, mounted on a callback a case may swap between renders. */
interface EventCallbackRig {
  /** The handler of the render that committed last. */
  handler(): Handler;
  /** Re-renders the hook on another callback, committing it. */
  rerender(next: Handler): void;
}

afterEach(cleanup);

/** A stub callback answering with its own tag and with the arguments it was called with. */
function tagged(tag: string): Mock<Handler> {
  return vi.fn<Handler>((value, label) => `${tag}:${value}:${label}`);
}

function renderEventCallback(initialCallback: Handler): EventCallbackRig {
  const hook = renderHook(({ latest }: { latest: Handler }) => useEventCallback(latest), {
    initialProps: { latest: initialCallback },
  });
  return {
    handler: () => hook.result.current,
    rerender: (next: Handler) => hook.rerender({ latest: next }),
  };
}

/** A probe that answers from its handler while rendering, so a case sees the callback of the last commit. */
function AnswerProbe({ callback }: { callback: Handler }): ReactElement {
  const handler = useEventCallback(callback);
  return <output data-testid="answer">{handler(1, 'render')}</output>;
}

test('the handler keeps its identity across renders and across the callbacks it is given', () => {
  const rig = renderEventCallback(tagged('first'));
  const handler = rig.handler();

  rig.rerender(tagged('second'));

  expect(rig.handler()).toBe(handler);
});

test('the handler passes every argument through and answers with what the callback returned', () => {
  const callback = tagged('first');
  const rig = renderEventCallback(callback);

  expect(rig.handler()(7, 'buy')).toBe('first:7:buy');
  expect(callback.mock.calls).toEqual([[7, 'buy']]);
});

test('a handler captured before a change calls the callback of the last commit', () => {
  const first = tagged('first');
  const second = tagged('second');
  const rig = renderEventCallback(first);
  const handler = rig.handler();
  expect(handler(1, 'before')).toBe('first:1:before');

  rig.rerender(second);

  expect(handler(2, 'after')).toBe('second:2:after');
  expect(first.mock.calls).toEqual([[1, 'before']]);
  expect(second.mock.calls).toEqual([[2, 'after']]);
});

test('a handler used while rendering answers from the commit before that render', () => {
  const second = tagged('second');
  const { rerender } = render(<AnswerProbe callback={tagged('first')} />);
  expect(screen.getByTestId('answer').textContent).toBe('first:1:render');

  rerender(<AnswerProbe callback={second} />);
  expect(screen.getByTestId('answer').textContent).toBe('first:1:render');

  rerender(<AnswerProbe callback={second} />);
  expect(screen.getByTestId('answer').textContent).toBe('second:1:render');
});

test('a server render answers from the callback of that render and commits nothing', () => {
  const firstHtml = renderToString(<AnswerProbe callback={tagged('first')} />);
  const secondHtml = renderToString(<AnswerProbe callback={tagged('second')} />);

  expect(firstHtml).toContain('>first:1:render</output>');
  expect(secondHtml).toContain('>second:1:render</output>');
});

test('a handler captured before unmount still answers from the last committed callback', () => {
  const rig = renderEventCallback(tagged('first'));
  const handler = rig.handler();
  rig.rerender(tagged('second'));

  cleanup();

  expect(handler(3, 'gone')).toBe('second:3:gone');
});
