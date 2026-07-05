import * as React from 'react'

import { createExternalStore } from '@renderer/shared/state/create-external-store'

/**
 * Per-browser-tab display state published by the fullscreen terminal page:
 * the OSC title set by the foreground app and whether that app is Claude
 * Code. The tab strip uses it for the tab title, favicon, and to suppress
 * the command-activity stop indicator.
 */
export interface TerminalTabDisplayState {
  title: string | null
  claudeCode: boolean
}

const displayStore = createExternalStore<ReadonlyMap<number, TerminalTabDisplayState>>({
  initial: new Map<number, TerminalTabDisplayState>(),
})

function normalizeBrowserTabId(browserTabId: number | null | undefined): number | null {
  return typeof browserTabId === 'number' && Number.isFinite(browserTabId)
    ? browserTabId
    : null
}

export function setTerminalTabDisplayState(
  browserTabId: number | null | undefined,
  state: TerminalTabDisplayState,
): void {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return

  displayStore.setState((current) => {
    const existing = current.get(normalizedBrowserTabId)
    const empty = !state.title && !state.claudeCode
    if (empty && !existing) return current
    if (existing && existing.title === state.title && existing.claudeCode === state.claudeCode) {
      return current
    }

    const next = new Map(current)
    if (empty) {
      next.delete(normalizedBrowserTabId)
    } else {
      next.set(normalizedBrowserTabId, state)
    }
    return next
  })
}

/**
 * Page-side counterpart of setTerminalTabDisplayState: internal pages (the
 * chat page's terminal dock, the terminal popout page) post to the host,
 * while host-rendered surfaces write the store directly.
 */
export function publishTerminalTabDisplayState(
  browserTabId: number | null | undefined,
  state: TerminalTabDisplayState,
): void {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return

  if (typeof window !== 'undefined' && window.contentViewPage) {
    window.contentViewPage.postMessage('terminal:display-changed', {
      title: state.title,
      claudeCode: state.claudeCode,
    })
    return
  }

  setTerminalTabDisplayState(normalizedBrowserTabId, state)
}

export function useTerminalTabDisplaySnapshot(): ReadonlyMap<number, TerminalTabDisplayState> {
  return React.useSyncExternalStore(
    displayStore.subscribe,
    displayStore.getSnapshot,
    displayStore.getSnapshot,
  )
}

export function useTerminalTabClaudeCode(browserTabId: number | null | undefined): boolean {
  const snapshot = useTerminalTabDisplaySnapshot()
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  return normalizedBrowserTabId !== null && snapshot.get(normalizedBrowserTabId)?.claudeCode === true
}
