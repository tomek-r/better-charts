import { OutlineIcon } from './OutlineIcon';

/** 16px calendar icon drawn as SVG from 24-unit paths, so it keeps one size and rides the text baseline like the
 * other shared icons. It marks a date field, whose native calendar popup the operating system draws. */
export function CalendarIcon({ className }: { className: string }) {
  return (
    <OutlineIcon className={className}>
      <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
      <path d="M4 11h16" />
    </OutlineIcon>
  );
}
