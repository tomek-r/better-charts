// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, useState, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  ErrorNotification,
  ErrorNotifications,
  ErrorNotificationsProvider,
  useErrorNotification,
  useNotifyError,
} from '../src/shared/ui/notification/ErrorNotifications';

afterEach(cleanup);

/** The page every case runs on: the notice list under a profiler, beside the case's own components. */
function NotificationsPage({ onCommit, children }: { onCommit: () => void; children: ReactNode }) {
  return (
    <ErrorNotificationsProvider>
      <Profiler id="notifications" onRender={onCommit}>
        <ErrorNotifications />
      </Profiler>
      {children}
    </ErrorNotificationsProvider>
  );
}

/** Renders one page and hands the case the list's commits, its alerts and a way to change its components. */
function renderPage(children: ReactNode) {
  const commits = { count: 0 };
  const onCommit = () => {
    commits.count += 1;
  };
  const view = render(<NotificationsPage onCommit={onCommit}>{children}</NotificationsPage>);
  return {
    /** How many times the notice list has committed a render. */
    commits,
    /** The message of every rendered alert, in render order. */
    alerts: () => screen.queryAllByRole('alert').map((alert) => alert.textContent ?? ''),
    /** Replaces the page's own components, the way the next state of a case renders them. */
    show: (next: ReactNode) => view.rerender(<NotificationsPage onCommit={onCommit}>{next}</NotificationsPage>),
  };
}

/** Hands the error hook the message the page is reporting. */
function ErrorMessageProbe({ message }: { message: string | undefined }) {
  useErrorNotification(message);
  return null;
}

/** Offers the button a case presses to report an error through the notify hook. */
function NotifyButton({ message, noticeKey }: { message: string; noticeKey?: string }) {
  const notifyError = useNotifyError();
  return (
    <button type="button" onClick={() => notifyError(message, noticeKey)}>
      Report the failure
    </button>
  );
}

/** Holds one error component the user's own press unmounts, without rendering the notice list again. */
function DismissedNotice() {
  const [shown, setShown] = useState(true);
  return (
    <>
      {shown ? <ErrorNotification message="boom" /> : null}
      <button type="button" onClick={() => setShown(false)}>
        Unmount the dismissed error
      </button>
    </>
  );
}

/** A component that asks for the error store the provider was never asked to make. */
function ProviderlessNotify() {
  useNotifyError();
  return null;
}

/** Presses the dismiss button of the only alert and lets its exit animation finish. */
function dismissOnlyAlert(): void {
  const alert = screen.getByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss error notification' }));
  fireEvent(alert, new Event('animationend'));
}

/** What the notice list shows for the message the page hands the error hook. */
const HOOK_MESSAGE_CASES: readonly {
  name: string;
  message: string | undefined;
  shows: string;
  alerts: readonly string[];
}[] = [
  { name: 'a message', message: 'boom', shows: 'its notice', alerts: ['Boom'] },
  { name: 'an empty message', message: '', shows: 'no notice', alerts: [] },
  { name: 'no message', message: undefined, shows: 'no notice', alerts: [] },
];

for (const hookCase of HOOK_MESSAGE_CASES) {
  test(`useErrorNotification with ${hookCase.name} shows ${hookCase.shows}`, () => {
    const page = renderPage(<ErrorMessageProbe message={hookCase.message} />);

    expect(page.alerts()).toEqual(hookCase.alerts);
  });
}

test('useErrorNotification shows every new message the page reports as its own notice', () => {
  const page = renderPage(<ErrorMessageProbe message="boom" />);

  page.show(<ErrorMessageProbe message="bang" />);

  expect(page.alerts()).toEqual(['Boom', 'Bang']);
});

test('useNotifyError reports the failure a component hands it', () => {
  const page = renderPage(<NotifyButton message="saved" />);

  fireEvent.click(screen.getByRole('button', { name: 'Report the failure' }));

  expect(page.alerts()).toEqual(['Saved']);
});

test('an error hook outside the provider names the provider it needs', () => {
  expect(() => render(<ProviderlessNotify />)).toThrow('Error notifications require ErrorNotificationsProvider.');
});

test('an error component shows its message and retires the notice when it unmounts', () => {
  const page = renderPage(<ErrorNotification message="boom" />);

  expect(page.alerts()).toEqual(['Boom']);
  page.show(null);
  expect(page.alerts()).toEqual([]);
});

test('an error component with no message shows nothing', () => {
  const page = renderPage(<ErrorNotification message={undefined} />);

  expect(page.alerts()).toEqual([]);
});

test('an error component with a notice key updates its own notice in place', () => {
  const page = renderPage(<ErrorNotification message="first" noticeKey="price" />);

  expect(page.alerts()).toEqual(['First']);
  page.show(<ErrorNotification message="second" noticeKey="price" />);
  expect(page.alerts()).toEqual(['Second']);
});

test('clearing the message of a keyed error component retires its notice', () => {
  const page = renderPage(<ErrorNotification message="first" noticeKey="price" />);

  expect(page.alerts()).toEqual(['First']);
  page.show(<ErrorNotification message={undefined} noticeKey="price" />);
  expect(page.alerts()).toEqual([]);
});

test('unmounting a keyed error component retires only the notice it keyed', () => {
  const page = renderPage(
    <>
      <ErrorNotification message="same" />
      <ErrorNotification message="same" noticeKey="price" />
    </>,
  );

  expect(page.alerts()).toEqual(['Same', 'Same']);
  page.show(<ErrorNotification message="same" />);
  expect(page.alerts()).toEqual(['Same']);
});

test('a keyed error component with no message retires no notice under its key', () => {
  const page = renderPage(
    <>
      <ErrorNotification message={undefined} noticeKey="price" />
      <NotifyButton message="saved" noticeKey="price" />
    </>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Report the failure' }));
  expect(page.alerts()).toEqual(['Saved']);
  page.show(<NotifyButton message="saved" noticeKey="price" />);
  expect(page.alerts()).toEqual(['Saved']);
});

test('dismissing an alert removes its notice once the alert has left', () => {
  const page = renderPage(<ErrorNotification message="boom" />);

  expect(page.alerts()).toEqual(['Boom']);
  dismissOnlyAlert();
  expect(page.alerts()).toEqual([]);
});

test('retiring a notice the user already dismissed leaves the notice list out of the render', () => {
  const page = renderPage(
    <>
      <DismissedNotice />
      <NotifyButton message="other" />
    </>,
  );

  dismissOnlyAlert();
  fireEvent.click(screen.getByRole('button', { name: 'Report the failure' }));
  const commitsBeforeUnmount = page.commits.count;
  fireEvent.click(screen.getByRole('button', { name: 'Unmount the dismissed error' }));

  expect(page.commits.count).toBe(commitsBeforeUnmount);
  expect(page.alerts()).toEqual(['Other']);
});
