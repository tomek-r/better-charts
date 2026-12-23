import type { ReactNode } from 'react';

/**
 * One rail button that names one thing and stays pressed while that thing is on: a tool with no group of its
 * own, and the switches that stand beside the tools. `label` is the words its accessible name and its title
 * carry, and the glyph it draws comes in as its child.
 */
export function RailButton({
  label,
  active,
  onPress,
  children,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`tool-rail-btn${active ? ' active' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onPress}
    >
      {children}
    </button>
  );
}
