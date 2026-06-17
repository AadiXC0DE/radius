export type TerminalShortcutAction = 'new-tab' | 'close-tab'

type FocusedTerminalShortcutScope = {
  id: string
  run: (action: TerminalShortcutAction) => void
}

let focusedScope: FocusedTerminalShortcutScope | null = null

export function setFocusedTerminalShortcutScope(scope: FocusedTerminalShortcutScope): void {
  focusedScope = scope
}

export function clearFocusedTerminalShortcutScope(id: string): void {
  if (focusedScope?.id === id) focusedScope = null
}

export function runFocusedTerminalShortcut(action: TerminalShortcutAction): boolean {
  if (!focusedScope) return false
  focusedScope.run(action)
  return true
}
