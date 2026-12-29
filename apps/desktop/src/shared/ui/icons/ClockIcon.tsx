import { OutlineIcon } from './OutlineIcon';

/** 16px clock icon drawn as SVG from 24-unit paths, so it keeps one size and rides the text baseline like the
 * other shared icons. It marks a time field, whose native clock popup the operating system draws. */
export function ClockIcon({ className }: { className: string }) {
  return (
    <OutlineIcon className={className}>
      <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
      <path d="M12 7v5l3 2" />
    </OutlineIcon>
  );
}
