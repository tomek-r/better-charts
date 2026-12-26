// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps, type ReactElement, type SetStateAction } from 'react';
import { afterEach, expect, test } from 'vitest';
import { OrderTicketReview } from '../src/features/order-ticket/review/OrderTicketReview';
import type { OrderCheckResult, RiskSide } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

type ReviewProps = ComponentProps<typeof OrderTicketReview>;

/** The account the review reads its money format and margin thresholds from. */
const REVIEW_ACCOUNT = {
  currency: 'USD',
  currencyDigits: 2,
  marginCallLevel: '50',
  stopOutLevel: '20',
  marginLevelsUnit: 'percent',
};

/** The figures the ticket holds itself, shown until the broker's check answers. */
const LOCAL_FIGURES = { entry: '1.2650', stopLoss: '1.2600', takeProfit: '1.2750', volume: '0.20' };

/** The check the broker passed for this ticket. */
const ACCEPTED_CHECK: OrderCheckResult = {
  draftVersion: 4,
  draftId: 'draft-review',
  accountLogin: '778899',
  brokerServer: 'Broker-Live',
  symbol: 'GBPUSD',
  side: 'buy',
  orderKind: 'limit',
  volume: '0.20',
  requestedEntry: '1.26500',
  checkPrice: '1.26500',
  stopLoss: '1.26000',
  takeProfit: '1.27500',
  checkPassed: true,
  retcode: 0,
  lastError: 0,
  balance: '5000.00',
  equity: '5000.00',
  profit: '0.00',
  margin: '250.00',
  freeMargin: '4750.00',
  marginLevel: '2000.00',
  comment: '',
  checkedAtMs: 1_700_000_000_000,
};

/** The refusal every rejection case starts from; each case swaps in the comment the broker sent. */
const REJECTED_CHECK: OrderCheckResult = {
  ...ACCEPTED_CHECK,
  checkPassed: false,
  retcode: 10019,
  comment: 'Not enough money',
};

/** The notice a refused check with the broker's comment reads. */
const COMMENTED_REFUSAL = 'Not enough money (code 10019). Adjust the ticket and start the review again.';

/** The notice a refused check without a comment reads. */
const BARE_REFUSAL = 'Retcode 10019. Adjust the ticket and start the review again.';

/** The reason the ticket reports once the check passed but the submit stays blocked. */
const BLOCKED_REASON = 'Risk preview is stale';

/** The warning the card reports when the entry passed the stop level. */
const STOP_ENTRY_MESSAGE = 'Stop loss is above the entry price';

/** The review of an eligible ticket: a passing check, a submit allowed, nothing flagged. */
const ELIGIBLE_REVIEW: ReviewProps = {
  account: REVIEW_ACCOUNT,
  canSubmitOrder: true,
  effectiveVolume: '0.10',
  localFigures: LOCAL_FIGURES,
  orderCheck: ACCEPTED_CHECK,
  orderCheckError: undefined,
  orderCheckLoading: false,
  orderKindDisplay: 'Limit',
  passedStopEntry: undefined,
  ticketBlockedReason: undefined,
  riskSide: 'buy',
  setTicketStage: () => undefined,
  submitOrder: () => Promise.resolve(),
  submitStatus: undefined,
  submittingSide: undefined,
};

afterEach(cleanup);

interface ReviewHarness {
  /** The element the card and the notification region both render into. */
  readonly container: HTMLElement;
  /** The sides the send button asked to submit, in click order. */
  readonly submittedSides: RiskSide[];
  /** The stages the cancel button asked the card to return to, in click order. */
  readonly requestedStages: Array<SetStateAction<'edit' | 'review'>>;
  /** Re-renders the same card with other props, keeping the provider and the recorders. */
  rerender(overrides: Partial<ReviewProps>): void;
}

/** The card inside the notifications provider, beside the region that shows the notices it reports. */
function reviewTree(props: ReviewProps): ReactElement {
  return (
    <ErrorNotificationsProvider>
      <OrderTicketReview {...props} />
      <ErrorNotifications />
    </ErrorNotificationsProvider>
  );
}

function renderReview(overrides: Partial<ReviewProps> = {}): ReviewHarness {
  const submittedSides: RiskSide[] = [];
  const requestedStages: Array<SetStateAction<'edit' | 'review'>> = [];
  const propsFor = (extra: Partial<ReviewProps>): ReviewProps => ({
    ...ELIGIBLE_REVIEW,
    ...overrides,
    ...extra,
    submitOrder: (side) => {
      submittedSides.push(side);
      return Promise.resolve();
    },
    setTicketStage: (stage) => {
      requestedStages.push(stage);
    },
  });
  const view = render(reviewTree(propsFor({})));
  return {
    container: view.container,
    submittedSides,
    requestedStages,
    rerender: (extra) => view.rerender(reviewTree(propsFor(extra))),
  };
}

/** One of the card's buttons by position: the send button comes first, the cancel button second. */
function cardButton(index: number, name: string): HTMLButtonElement {
  const element = screen.getAllByRole('button')[index];
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`the review card rendered no ${name} button`);
  }
  return element;
}

function sendButton(): HTMLButtonElement {
  return cardButton(0, 'send');
}

function cancelButton(): HTMLButtonElement {
  return cardButton(1, 'cancel');
}

/** The notices the card reported, oldest first, as the notification region reads them. */
function noticeTexts(): Array<string | null> {
  return screen.queryAllByRole('alert').map((alert) => alert.textContent);
}

/**
 * The summary line of the review head: side, order kind and volume, joined by separators. The
 * separator icon carries a real space on either side, so the parts read two spaces apart.
 */
function headSummary(container: HTMLElement): string {
  const summary = container.querySelector('.ticket-review-head span');
  if (summary === null) {
    throw new Error('the review head rendered no summary line');
  }
  return summary.textContent ?? '';
}

/** How many separator icons the head puts between the parts of its summary line. */
function headSeparators(container: HTMLElement): number {
  return container.querySelectorAll('.ticket-review-head span svg').length;
}

interface ButtonCase {
  name: string;
  props: Partial<ReviewProps>;
  /** What the send button reads. */
  label: string;
  /** The send button's aria-busy attribute. */
  busy: 'true' | 'false';
  /** Whether the send button refuses a click. */
  disabled: boolean;
}

const BUTTON_CASES: readonly ButtonCase[] = [
  { name: 'an idle ticket that may submit', props: {}, label: 'Send order', busy: 'false', disabled: false },
  {
    name: 'an idle ticket whose check has not cleared',
    props: { canSubmitOrder: false },
    label: 'Send order',
    busy: 'false',
    disabled: true,
  },
  {
    name: 'a submit in flight',
    props: { submittingSide: 'buy' },
    label: 'Sending…',
    busy: 'true',
    disabled: true,
  },
  {
    name: 'a sell submit in flight that may not submit again',
    props: { submittingSide: 'sell', canSubmitOrder: false },
    label: 'Sending…',
    busy: 'true',
    disabled: true,
  },
  {
    name: 'an OrderCheck in flight',
    props: { orderCheck: undefined, orderCheckLoading: true },
    label: 'Checking with MT5…',
    busy: 'true',
    disabled: false,
  },
  {
    name: 'a submit in flight while an OrderCheck loads',
    props: { submittingSide: 'buy', orderCheck: undefined, orderCheckLoading: true },
    label: 'Sending…',
    busy: 'true',
    disabled: true,
  },
  {
    name: 'a loading flag left beside a result',
    props: { orderCheckLoading: true },
    label: 'Send order',
    busy: 'false',
    disabled: false,
  },
  {
    name: 'a loading flag left beside a failure',
    props: { orderCheck: undefined, orderCheckLoading: true, orderCheckError: 'OrderCheck failed.' },
    label: 'Send order',
    busy: 'false',
    disabled: false,
  },
  {
    name: 'no loading flag and no OrderCheck',
    props: { orderCheck: undefined, orderCheckLoading: false },
    label: 'Send order',
    busy: 'false',
    disabled: false,
  },
];

for (const buttonCase of BUTTON_CASES) {
  test(`the send button of ${buttonCase.name} reads its state`, () => {
    renderReview(buttonCase.props);

    const button = sendButton();
    expect(button.textContent).toBe(buttonCase.label);
    expect(button.getAttribute('aria-busy')).toBe(buttonCase.busy);
    expect(button.disabled).toBe(buttonCase.disabled);
  });
}

interface SideCase {
  name: string;
  riskSide: RiskSide;
  /** The side word the review head leads with. */
  sideWord: string;
  /** The send button's class list. */
  className: string;
}

const SIDE_CASES: readonly SideCase[] = [
  { name: 'a buy ticket', riskSide: 'buy', sideWord: 'Buy', className: 'ticket-cta side-buy send' },
  { name: 'a sell ticket', riskSide: 'sell', sideWord: 'Sell', className: 'ticket-cta side-sell send' },
  { name: 'a ticket with no side yet', riskSide: '', sideWord: 'Sell', className: 'ticket-cta side- send' },
];

for (const sideCase of SIDE_CASES) {
  test(`the head and the send button of ${sideCase.name} carry its side`, () => {
    const { container } = renderReview({ riskSide: sideCase.riskSide });

    expect(headSummary(container)).toBe(`${sideCase.sideWord}  Limit  0.10`);
    expect(sendButton().className).toBe(sideCase.className);
  });
}

interface HeadCase {
  name: string;
  effectiveVolume: string;
  /** The whole summary line of the review head, its parts two spaces apart around each separator. */
  summary: string;
  /** How many separators the line carries. */
  separators: number;
}

const HEAD_CASES: readonly HeadCase[] = [
  { name: 'a volume to send', effectiveVolume: '0.10', summary: 'Buy  Limit  0.10', separators: 2 },
  { name: 'no volume yet', effectiveVolume: '', summary: 'Buy  Limit  —', separators: 2 },
];

for (const headCase of HEAD_CASES) {
  test(`the review head lists the side, the order kind and ${headCase.name}`, () => {
    const { container } = renderReview({ effectiveVolume: headCase.effectiveVolume });

    expect(headSummary(container)).toBe(headCase.summary);
    expect(headSeparators(container)).toBe(headCase.separators);
  });
}

test('a passing check reports no refusal notice', () => {
  renderReview();

  expect(noticeTexts()).toEqual([]);
});

interface RejectionCase {
  name: string;
  /** The comment the broker sent with the refusal. */
  comment: string;
  /** What the notice reads, after the notice's own capitalisation of its first letter. */
  notice: string;
}

const REJECTION_CASES: readonly RejectionCase[] = [
  { name: 'a comment the broker wrote', comment: 'Not enough money', notice: COMMENTED_REFUSAL },
  { name: 'a comment padded with spaces', comment: '  Not enough money  ', notice: COMMENTED_REFUSAL },
  { name: 'a comment of spaces only', comment: '   ', notice: BARE_REFUSAL },
  { name: 'no comment at all', comment: '', notice: BARE_REFUSAL },
  {
    name: 'a comment that reads like the emptiness check placeholder',
    comment: 'Stryker was here!',
    notice: 'Stryker was here! (code 10019). Adjust the ticket and start the review again.',
  },
];

for (const rejectionCase of REJECTION_CASES) {
  test(`a refused check reports the broker's answer for ${rejectionCase.name}`, () => {
    renderReview({ orderCheck: { ...REJECTED_CHECK, comment: rejectionCase.comment } });

    expect(noticeTexts()).toEqual([rejectionCase.notice]);
  });
}

test('a new check replaces the refusal notice the previous one reported', () => {
  const harness = renderReview({ orderCheck: REJECTED_CHECK });
  expect(noticeTexts()).toEqual([COMMENTED_REFUSAL]);

  harness.rerender({ orderCheck: ACCEPTED_CHECK });
  expect(noticeTexts()).toEqual([]);

  harness.rerender({ orderCheck: { ...REJECTED_CHECK, comment: 'Trade disabled' } });
  expect(noticeTexts()).toEqual(['Trade disabled (code 10019). Adjust the ticket and start the review again.']);
});

test('a passed stop entry reaches the user once, through its notice', () => {
  renderReview({ passedStopEntry: STOP_ENTRY_MESSAGE });

  expect(noticeTexts()).toEqual([STOP_ENTRY_MESSAGE]);
  expect(screen.getAllByText(STOP_ENTRY_MESSAGE)).toHaveLength(1);
});

test('an empty stop entry notice reports nothing', () => {
  renderReview({ passedStopEntry: '' });

  expect(noticeTexts()).toEqual([]);
});

interface BlockedCase {
  name: string;
  props: Partial<ReviewProps>;
  /** The notices the card reports for that ticket. */
  notices: readonly string[];
}

const BLOCKED_CASES: readonly BlockedCase[] = [
  {
    name: 'a ticket the check passed but may not submit',
    props: { canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON },
    notices: [BLOCKED_REASON],
  },
  {
    name: 'a ticket the check passed and may submit',
    props: { canSubmitOrder: true, ticketBlockedReason: BLOCKED_REASON },
    notices: [],
  },
  {
    name: 'a ticket whose submit is locked',
    props: {
      canSubmitOrder: false,
      ticketBlockedReason: BLOCKED_REASON,
      submitStatus: { kind: 'locked', text: 'Order send is locked.' },
    },
    notices: [],
  },
  {
    name: 'a ticket whose check is still loading',
    props: { canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON, orderCheckLoading: true },
    notices: [],
  },
  {
    name: 'a ticket whose check failed',
    props: { canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON, orderCheckError: 'OrderCheck failed.' },
    notices: [],
  },
  {
    name: 'a ticket with no check yet',
    props: { canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON, orderCheck: undefined },
    notices: [],
  },
  {
    name: 'a ticket whose check was refused',
    props: { canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON, orderCheck: REJECTED_CHECK },
    notices: [COMMENTED_REFUSAL],
  },
];

for (const blockedCase of BLOCKED_CASES) {
  test(`the review reports the blocked reason for ${blockedCase.name}`, () => {
    renderReview(blockedCase.props);

    expect(noticeTexts()).toEqual(blockedCase.notices);
  });
}

test('a blocked reason reaches the user once, through its notice', () => {
  renderReview({ canSubmitOrder: false, ticketBlockedReason: BLOCKED_REASON });

  expect(screen.getAllByText(BLOCKED_REASON)).toHaveLength(1);
});

interface SilentCase {
  name: string;
  props: Partial<ReviewProps>;
}

/** Cards with nothing to report: no check refused, no stop entry passed, no reason while they may submit. */
const SILENT_CASES: readonly SilentCase[] = [
  {
    name: 'nothing to report',
    props: { orderCheck: undefined, passedStopEntry: undefined, ticketBlockedReason: undefined },
  },
  { name: 'empty notice texts', props: { orderCheck: undefined, passedStopEntry: '', ticketBlockedReason: '' } },
];

for (const silentCase of SILENT_CASES) {
  test(`the card mounts no notification when it has ${silentCase.name}`, () => {
    // A card with nothing to report mounts no notice at all, so it needs no notifications provider.
    render(<OrderTicketReview {...ELIGIBLE_REVIEW} {...silentCase.props} />);

    expect(sendButton().textContent).toBe('Send order');
  });
}

interface SubmitCase {
  name: string;
  riskSide: RiskSide;
}

const SUBMIT_CASES: readonly SubmitCase[] = [
  { name: 'a buy ticket', riskSide: 'buy' },
  { name: 'a sell ticket', riskSide: 'sell' },
  { name: 'a ticket with no side yet', riskSide: '' },
];

for (const submitCase of SUBMIT_CASES) {
  test(`sending ${submitCase.name} hands its side to the order flow once per click`, () => {
    const harness = renderReview({ riskSide: submitCase.riskSide });

    fireEvent.click(sendButton());
    fireEvent.click(sendButton());

    expect(harness.submittedSides).toEqual([submitCase.riskSide, submitCase.riskSide]);
    expect(harness.requestedStages).toEqual([]);
  });
}

test('cancelling returns the ticket to the edit stage once and never submits', () => {
  const harness = renderReview();

  fireEvent.click(cancelButton());

  expect(harness.requestedStages).toEqual(['edit']);
  expect(harness.submittedSides).toEqual([]);
});
