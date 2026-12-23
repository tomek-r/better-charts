/**
 * The on/off mark of a menu row. The row's own aria-checked says which way it stands, so the mark carries
 * no state of its own and stays out of the accessibility tree.
 */
export function MenuSwitch() {
  return (
    <span className="menu-switch" aria-hidden="true">
      <span />
    </span>
  );
}
