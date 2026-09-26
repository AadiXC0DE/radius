import * as React from 'react'

import { createExternalStore } from '@renderer/shared/state/create-external-store'

export const TERMINAL_INTERRUPT_COMMAND_EVENT = 'browser-shell:terminal-interrupt-command'

interface TerminalInterruptCommandEventDetail {
  browserTabId: number
}

type TerminalCommandInterruptHandler = () => boolean | void

const commandRunningStore = createExternalStore<ReadonlyMap<number, boolean>>({
  initial: new Map<number, boolean>(),
})

export const terminalTabCommandRunningStore = {
  getSnapshot: commandRunningStore.getSnapshot,
  subscribe: commandRunningStore.subscribe,
}
const interruptHandlersByBrowserTabId = new Map<number, Set<TerminalCommandInterruptHandler>>()

function normalizeBrowserTabId(browserTabId: number | null | undefined): number | null {
  return typeof browserTabId === 'number' && Number.isFinite(browserTabId)
    ? browserTabId
    : null
}

export function setTerminalTabCommandRunning(
  browserTabId: number | null | undefined,
  running: boolean,
): void {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return

  commandRunningStore.setState((current) => {
    if ((current.get(normalizedBrowserTabId) === true) === running) return current

    const next = new Map(current)
    if (running) {
      next.set(normalizedBrowserTabId, true)
    } else {
      next.delete(normalizedBrowserTabId)
    }
    return next
  })
}

export function publishTerminalTabCommandRunning(
  browserTabId: number | null | undefined,
  running: boolean,
): void {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return

  if (typeof window !== 'undefined' && window.contentViewPage) {
    window.contentViewPage.postMessage('terminal:command-running-changed', { running })
    return
  }

  setTerminalTabCommandRunning(normalizedBrowserTabId, running)
}

export function useTerminalTabCommandRunning(browserTabId: number | null | undefined): boolean {
  const snapshot = useTerminalTabCommandRunningSnapshot()
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  return normalizedBrowserTabId !== null && snapshot.get(normalizedBrowserTabId) === true
}

export function useTerminalTabCommandRunningSnapshot(): ReadonlyMap<number, boolean> {
  return React.useSyncExternalStore(
    commandRunningStore.subscribe,
    commandRunningStore.getSnapshot,
    commandRunningStore.getSnapshot,
  )
}

export function registerTerminalTabCommandInterruptHandler(
  browserTabId: number | null | undefined,
  handler: TerminalCommandInterruptHandler,
): () => void {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return () => {}

  let handlers = interruptHandlersByBrowserTabId.get(normalizedBrowserTabId)
  if (!handlers) {
    handlers = new Set()
    interruptHandlersByBrowserTabId.set(normalizedBrowserTabId, handlers)
  }
  handlers.add(handler)

  return () => {
    handlers?.delete(handler)
    if (handlers?.size === 0) interruptHandlersByBrowserTabId.delete(normalizedBrowserTabId)
  }
}

export function requestTerminalTabCommandInterrupt(browserTabId: number | null | undefined): boolean {
  const normalizedBrowserTabId = normalizeBrowserTabId(browserTabId)
  if (normalizedBrowserTabId === null) return false

  let handled = false
  const handlers = interruptHandlersByBrowserTabId.get(normalizedBrowserTabId)
  if (handlers) {
    for (const handler of handlers) {
      handled = handler() !== false || handled
    }
  }
  if (handled) return true

  window.dispatchEvent(new CustomEvent<TerminalInterruptCommandEventDetail>(
    TERMINAL_INTERRUPT_COMMAND_EVENT,
    { detail: { browserTabId: normalizedBrowserTabId } },
  ))
  return false
}
