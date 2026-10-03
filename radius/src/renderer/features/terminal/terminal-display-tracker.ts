import { detectTerminalCliAppId } from '@shared/terminal/cli-apps'
import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'

import type { TerminalTabDisplayState } from './terminal-tab-display-store'

export const EMPTY_TERMINAL_TAB_DISPLAY: TerminalTabDisplayState = {
  title: null,
  cliAppId: null,
}

export function deriveTerminalTabDisplayState(
  snapshot: BrowserShellTerminalSnapshot | null | undefined,
): TerminalTabDisplayState {
  return {
    title: snapshot?.title?.trim() || null,
    cliAppId: detectTerminalCliAppId(snapshot),
    ...(snapshot?.cwd?.trim() ? { cwd: snapshot.cwd.trim() } : {}),
    ...(snapshot?.projectPath?.trim() ? { sessionProjectPath: snapshot.projectPath.trim() } : {}),
  }
}

function displayEquals(a: TerminalTabDisplayState, b: TerminalTabDisplayState): boolean {
  return a.title === b.title && a.cliAppId === b.cliAppId &&
    (a.cwd ?? null) === (b.cwd ?? null) &&
    (a.sessionProjectPath ?? null) === (b.sessionProjectPath ?? null)
}

/**
 * Tracks per-terminal-instance display state on a terminal surface (dock or
 * popout page) and dedupes what gets published to the host. Framework-free so
 * components can hold one in a ref.
 */
export function createTerminalDisplayTracker() {
  let displayByInstanceId: Record<string, TerminalTabDisplayState> = {}
  let lastPublished: TerminalTabDisplayState | null = null

  return {
    /** Records a snapshot's display state; returns true when it changed. */
    update(instanceId: string, snapshot: BrowserShellTerminalSnapshot | null): boolean {
      const display = deriveTerminalTabDisplayState(snapshot)
      const current = displayByInstanceId[instanceId]
      if (current && displayEquals(current, display)) return false
      displayByInstanceId = { ...displayByInstanceId, [instanceId]: display }
      return true
    },

    /** Drops a closed instance; returns true when it was tracked. */
    remove(instanceId: string): boolean {
      if (displayByInstanceId[instanceId] === undefined) return false
      const next = { ...displayByInstanceId }
      delete next[instanceId]
      displayByInstanceId = next
      return true
    },

    clear(): void {
      displayByInstanceId = {}
    },

    /**
     * The display state the tab should show: the active instance's state
     * while the surface owns the tab, empty otherwise.
     */
    displayFor(activeInstanceId: string, ownsTab: boolean): TerminalTabDisplayState {
      return (ownsTab ? displayByInstanceId[activeInstanceId] : null) ?? EMPTY_TERMINAL_TAB_DISPLAY
    },

    /** Dedupe gate: records and returns true when `display` differs from the last publish. */
    shouldPublish(display: TerminalTabDisplayState): boolean {
      if (lastPublished && displayEquals(lastPublished, display)) return false
      lastPublished = display
      return true
    },

    resetPublishDedupe(): void {
      lastPublished = null
    },
  }
}

export type TerminalDisplayTracker = ReturnType<typeof createTerminalDisplayTracker>
