import * as React from 'react'

import type {
  BrowserHarnessPreviewEnd,
  BrowserHarnessPreviewFrame,
  BrowserHarnessPreviewVisibility,
} from '@shared/browser-harness/preview-contracts'

/**
 * After the turn ends the tabs behind leave at once; the front one follows
 * after this beat, so the stack goes in two short steps rather than one cut.
 */
export const AGENT_BROWSER_PREVIEW_LINGER_MS = 300

/** Most tabs a chat's preview stack keeps (the window shows at most three of them). */
export const AGENT_BROWSER_PREVIEW_MAX_TILES = 6

export type AgentBrowserPreviewEntry = {
  /**
   * Newest frame per tab, in the order the agent first touched them. A tab
   * keeps its place as it updates (like Codex's PiP stack), so the stack
   * never reshuffles under the user.
   */
  tiles: BrowserHarnessPreviewFrame[]
  /** The most recent frame of any tab: identifies the turn. */
  frame: BrowserHarnessPreviewFrame
  ended: boolean
}

type Listener = () => void

function turnKey(frame: BrowserHarnessPreviewFrame): string {
  return `${frame.requestId}:${frame.turnId}`
}

export class AgentBrowserPreviewStore {
  private readonly entries = new Map<string, AgentBrowserPreviewEntry>()
  /** conversationId → the turn the user closed the preview for. */
  private readonly dismissedTurns = new Map<string, string>()
  private readonly lingerTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly listeners = new Set<Listener>()
  private version = 0

  constructor(private readonly lingerMs = AGENT_BROWSER_PREVIEW_LINGER_MS) {}

  pushFrame(frame: BrowserHarnessPreviewFrame): void {
    if (!frame?.conversationId || typeof frame.dataUrl !== 'string' || !frame.dataUrl.startsWith('data:image/')) return
    const current = this.entries.get(frame.conversationId)
    // A new turn starts a fresh stack: only tabs it drives belong in it.
    const sameTurn = current !== undefined && turnKey(current.frame) === turnKey(frame)
    const previous = sameTurn ? current.tiles : []
    const existing = previous.find((tile) => tile.targetWebContentsId === frame.targetWebContentsId)
    // Frames from one turn can arrive out of order.
    if (existing && existing.sequence >= frame.sequence) return
    let tiles = existing
      ? previous.map((tile) => (tile === existing ? frame : tile))
      : [...previous, frame]
    if (tiles.length > AGENT_BROWSER_PREVIEW_MAX_TILES) {
      // Drop the tab that has gone quiet longest, never the one just updated.
      const stalest = tiles.reduce((oldest, tile) => (tile.sequence < oldest.sequence ? tile : oldest))
      tiles = tiles.filter((tile) => tile !== stalest)
    }
    this.clearLinger(frame.conversationId)
    this.entries.set(frame.conversationId, { tiles, frame, ended: false })
    this.emit()
  }

  endTurn(event: BrowserHarnessPreviewEnd): void {
    for (const [conversationId, entry] of this.entries) {
      if (entry.frame.turnId !== event.turnId || entry.frame.requestId !== event.requestId) continue
      if (entry.ended) continue
      this.entries.set(conversationId, { ...entry, ended: true })
      this.clearLinger(conversationId)
      const timer = setTimeout(() => {
        this.lingerTimers.delete(conversationId)
        const latest = this.entries.get(conversationId)
        if (latest?.ended && latest.frame.turnId === event.turnId) {
          this.entries.delete(conversationId)
          this.emit()
        }
      }, this.lingerMs)
      this.lingerTimers.set(conversationId, timer)
      this.emit()
    }
  }

  /** The user switched to or away from a previewed tab between screenshots. */
  setTargetVisible(event: BrowserHarnessPreviewVisibility): void {
    const entry = event?.conversationId ? this.entries.get(event.conversationId) : undefined
    if (!entry || entry.frame.requestId !== event.requestId || entry.frame.turnId !== event.turnId) return
    const tile = entry.tiles.find((candidate) => candidate.targetWebContentsId === event.targetWebContentsId)
    if (!tile || tile.targetVisible === event.targetVisible) return
    const updated = { ...tile, targetVisible: event.targetVisible }
    this.entries.set(event.conversationId, {
      ...entry,
      tiles: entry.tiles.map((candidate) => (candidate === tile ? updated : candidate)),
      frame: entry.frame === tile ? updated : entry.frame,
    })
    this.emit()
  }

  get(conversationId: string | null | undefined): AgentBrowserPreviewEntry | null {
    return conversationId ? this.entries.get(conversationId) ?? null : null
  }

  /** Whether `webContentsId` is one of the tabs this chat's preview shows. */
  showsTarget(conversationId: string | null | undefined, webContentsId: number): boolean {
    return Boolean(this.get(conversationId)?.tiles.some((tile) => tile.targetWebContentsId === webContentsId))
  }

  /** Closed for the current turn; the next browser turn in this chat shows it again. */
  isDismissed(conversationId: string | null | undefined): boolean {
    const entry = this.get(conversationId)
    return Boolean(conversationId && entry && this.dismissedTurns.get(conversationId) === turnKey(entry.frame))
  }

  dismiss(conversationId: string): void {
    const entry = this.entries.get(conversationId)
    if (!entry || this.dismissedTurns.get(conversationId) === turnKey(entry.frame)) return
    this.dismissedTurns.set(conversationId, turnKey(entry.frame))
    this.emit()
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getVersion = (): number => this.version

  reset(): void {
    for (const timer of this.lingerTimers.values()) clearTimeout(timer)
    this.lingerTimers.clear()
    this.entries.clear()
    this.dismissedTurns.clear()
    this.emit()
  }

  private clearLinger(conversationId: string): void {
    const timer = this.lingerTimers.get(conversationId)
    if (timer) clearTimeout(timer)
    this.lingerTimers.delete(conversationId)
  }

  private emit(): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}

export const agentBrowserPreviewStore = new AgentBrowserPreviewStore()

let installed = false

/** Subscribe the window's preview stream once; safe to call from every chat surface. */
export function installAgentBrowserPreviewBridge(store = agentBrowserPreviewStore): void {
  if (installed) return
  const api = typeof window === 'undefined' ? undefined : window.browserShell?.browserHarnessPreview
  if (!api) return
  installed = true
  api.onFrame((frame) => store.pushFrame(frame))
  api.onEnd((event) => store.endTurn(event))
  api.onVisibility?.((event) => store.setTargetVisible(event))
}

export function useAgentBrowserPreview(conversationId: string | null | undefined): {
  entry: AgentBrowserPreviewEntry | null
  dismissed: boolean
} {
  React.useEffect(() => { installAgentBrowserPreviewBridge() }, [])
  React.useSyncExternalStore(agentBrowserPreviewStore.subscribe, agentBrowserPreviewStore.getVersion)
  return {
    entry: agentBrowserPreviewStore.get(conversationId),
    dismissed: agentBrowserPreviewStore.isDismissed(conversationId),
  }
}
