/**
 * Build a "select option then close menu" callback. The newtab card has three
 * dropdown menus (permissions, model, branch) that each follow the same
 * pattern: hand the new value to a state setter, then close the menu. This
 * helper lets each `useCallback` site declare the pair without restating the
 * close step.
 */
export function withMenuClose<T>(
  setter: (next: T) => void,
  closeMenu: () => void,
): (next: T) => void {
  return (next) => {
    setter(next)
    closeMenu()
  }
}
