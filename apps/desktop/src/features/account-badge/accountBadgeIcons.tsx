import type { ReactNode } from 'react';
import { OutlineIcon } from '../../shared/ui/icons/OutlineIcon';

const BANK_GLYPH: ReactNode = (
  <>
    <path d="M12 3L21 9H3Z" />
    <path d="M6 12V18" />
    <path d="M10 12V18" />
    <path d="M14 12V18" />
    <path d="M18 12V18" />
    <path d="M3 21H21" />
  </>
);

/** Outline classical bank kept minimal so it stays crisp at text size: a triangular roof, four evenly spaced plain
 * columns and one base line, all on whole or half units of the 24x24 box. Sized in em by its class. */
export function BankIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{BANK_GLYPH}</OutlineIcon>;
}

const MONEY_GLYPH: ReactNode = (
  <>
    <path d="M8.5 3H22.5V11" />
    <path d="M6 5.5H21V13.5" />
    <path d="M4.5 8H17.5A2 2 0 0 0 19.5 10V16A2 2 0 0 0 17.5 18H4.5A2 2 0 0 0 2.5 16V10A2 2 0 0 0 4.5 8Z" />
    <circle cx="11" cy="13" r="2.5" />
  </>
);

/** Outline stack of banknotes: the front note has notched corners and a centre coin, two more notes
 * peek out behind it toward the top right. Sized in em by its class. */
export function MoneyIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{MONEY_GLYPH}</OutlineIcon>;
}

const ACCOUNT_GLYPH: ReactNode = (
  <>
    <path d="M21 12A9 9 0 1 0 12 21" />
    <circle cx="11" cy="9" r="3" />
    <path d="M6 18.5C6 16 8 14.5 11 14.5" />
    <rect x="12.5" y="14" width="10" height="7.5" rx="1.5" />
    <path d="M12.5 17.75H22.5" strokeDasharray="2 1.6" />
  </>
);

/** Outline circle holding a person's head and shoulders, with a small card (a dashed line across its
 * middle) overlapping the bottom right. Sized in em by its class. */
export function AccountIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{ACCOUNT_GLYPH}</OutlineIcon>;
}
