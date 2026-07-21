export type TerminalShortcutAction = 'new-tab' | 'close-tab'

type FocusedTerminalShortcutScope = {
  id: string
  run: (action: TerminalShortcutAction) => void
}

let focusedScope: FocusedTerminalShortcutScope | null = null

function setBrowserTabShortcutTerminalFocus(focused: boolean): void {
  try {
    window.browserShell?.setBrowserTabShortcutFocus?.({
      source: 'local-terminal',
      terminal: focused,
    })
  } catch {
    // Shortcut focus is an optimization for main-process arbitration.
  }
}

export function setFocusedTerminalShortcutScope(scope: FocusedTerminalShortcutScope): void {
  focusedScope = scope
  setBrowserTabShortcutTerminalFocus(true)
}

export function clearFocusedTerminalShortcutScope(id: string): void {
  if (focusedScope?.id !== id) return
  focusedScope = null
  setBrowserTabShortcutTerminalFocus(false)
}

export function runFocusedTerminalShortcut(action: TerminalShortcutAction): boolean {
  if (!focusedScope) return false
  focusedScope.run(action)
  return true
}
