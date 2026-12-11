import type { ReactNode } from 'react';
import { OutlineIcon } from '../../shared/ui/icons/OutlineIcon';

const INDICATORS_GLYPH: ReactNode = (
  <>
    <path d="M5 20v-4M10 20v-7M15 20v-10" />
    <path d="M3.5 12l15.5-7M19 5l-3-0.6M19 5l-1.5 2.6" />
  </>
);

/** The icon of the Indicators button: three bars stepping up, with a trend line rising over them. */
export function IndicatorsIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{INDICATORS_GLYPH}</OutlineIcon>;
}

const INDICATOR_LINE_GLYPH: ReactNode = <path d="M3 16l4-4 4 3 6-7 4 3" />;

/** The glyph of an indicator row: the line an overlay indicator draws across the price pane. */
export function IndicatorLineIcon({ className }: { readonly className: string }) {
  return <OutlineIcon className={className}>{INDICATOR_LINE_GLYPH}</OutlineIcon>;
}
