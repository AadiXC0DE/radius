import type { NativeBrowserShellState, NativeBrowserShellTabSlotNode } from '@shared/native-shell/contracts'

// Presentation availability only; native activation remains the focus authority.
// Key by host WebContents, since retained Spaces can share a native window.
const splitHosts = new Set<number>()
const listeners = new Set<() => void>()

function leafCount(node: NativeBrowserShellTabSlotNode): number {
  return node.kind === 'leaf' ? 1 : node.children.reduce((sum, child) => sum + leafCount(child), 0)
}

export function updateSplitPaneShortcutScope(hostId: number, state: NativeBrowserShellState | null): void {
  const slot = state?.splitLayout.slots.find(slot => slot.id === state.splitLayout.activeSlotId)
  const enabled = Boolean(state && !state.browserContentHidden && !state.contentFullscreen &&
    !state.singlePaneLayout.enabled && slot && leafCount(slot.root) > 1)
  if (splitHosts.has(hostId) === enabled) return
  if (enabled) splitHosts.add(hostId)
  else splitHosts.delete(hostId)
  refreshSplitPaneShortcutScope()
}

// Warm retained-Space switches can change the focused logical host without
// changing either layout or emitting a native browser-window-focus event.
export function refreshSplitPaneShortcutScope(): void {
  for (const listener of listeners) listener()
}

export function hasSplitPaneShortcutScope(hostId: number): boolean {
  return splitHosts.has(hostId)
}

export function onSplitPaneShortcutScopeChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
