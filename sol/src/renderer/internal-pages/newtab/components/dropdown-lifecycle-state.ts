/**
 * Pure transition helper for the dropdown's open/close lifecycle. The hook in
 * `use-dropdown-lifecycle.ts` dispatches on `kind` to drive its underlying
 * React effects. Kept here so it can be unit-tested without pulling React
 * into the test runner.
 */
export type DropdownLifecycleEffect =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'noop' }

export function computeDropdownLifecycleEffect(
  isOpen: boolean,
  prevIsOpen: boolean,
): DropdownLifecycleEffect {
  if (isOpen && !prevIsOpen) return { kind: 'open' }
  if (!isOpen && prevIsOpen) return { kind: 'close' }
  return { kind: 'noop' }
}
