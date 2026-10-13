import * as React from 'react'

import { createExternalStore } from '@renderer/shared/state/create-external-store'
import type { TerminalCliAppId } from '@shared/terminal/cli-apps'

/**
 * Per-browser-tab display state published by a fullscreen terminal surface:
 * the OSC title, known CLI app (if any), and current working directory.
 * The tab strip uses it for the tab title, favicon, and command-activity
 * indicator; address chrome uses the directory without adopting the OSC title.
 */
export interface TerminalTabDisplayState {
  title: string | null
  cliAppId: TerminalCliAppId | null
  /** Current active terminal instance's directory, independent of its OSC title. */
  cwd?: string | null
  sessionProjectPath?: string | null
}

const displayStore = createExternalStore<ReadonlyMap<number, TerminalTabDisplayState>>({
  initial: new Map<number, TerminalTabDisplayState>(),
})

export const terminalTabDisplayStore = {
  getSnapshot: displayStore.getSnapshot,
  subscribe: displayStore.subscribe,
}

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
    const empty = !state.title && !state.cliAppId && !state.cwd
    if (empty && !existing) return current
    if (existing && existing.title === state.title && existing.cliAppId === state.cliAppId &&
      (existing.cwd ?? null) === (state.cwd ?? null) &&
      (existing.sessionProjectPath ?? null) === (state.sessionProjectPath ?? null)) {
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
      cliAppId: state.cliAppId,
      cwd: state.cwd,
      sessionProjectPath: state.sessionProjectPath,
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

export function useTerminalTabCliAppId(browserTabId: number | null | undefined): TerminalCliAppId | null {
  const snapshot = useTerminalTabDisplaySnapshot()
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  return normalizedBrowserTabId === null
    ? null
    : snapshot.get(normalizedBrowserTabId)?.cliAppId ?? null
}
