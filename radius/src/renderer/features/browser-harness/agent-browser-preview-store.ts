import * as React from 'react'
import { flushSync } from 'react-dom'
import { PreviewResumeGate } from './preview-resume-gate'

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

function turnKey(frame: Pick<BrowserHarnessPreviewFrame, 'requestId' | 'turnId'>): string {
  return `${frame.requestId}:${frame.turnId}`
}

export class AgentBrowserPreviewStore {
  private readonly entries = new Map<string, AgentBrowserPreviewEntry>()
  /** conversationId → the turn the user closed the preview for. */
  private readonly dismissedTurns = new Map<string, string>()
  /** Prevent a queued screenshot from resurrecting a target retired by main. */
  private readonly closedTargets = new Map<string, { turn: string; targets: Set<number> }>()
  private readonly lingerTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly listeners = new Set<Listener>()
  private version = 0

  constructor(private readonly lingerMs = AGENT_BROWSER_PREVIEW_LINGER_MS) {}

  pushFrame(frame: BrowserHarnessPreviewFrame): void {
    if (!frame?.conversationId || typeof frame.dataUrl !== 'string' || !frame.dataUrl.startsWith('data:image/')) return
    const closed = this.closedTargets.get(frame.conversationId)
    if (closed?.turn === turnKey(frame) && closed.targets.has(frame.targetWebContentsId)) return
    if (closed && closed.turn !== turnKey(frame)) this.closedTargets.delete(frame.conversationId)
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
    for (const [conversationId, closed] of this.closedTargets) {
      if (closed.turn === turnKey(event)) this.closedTargets.delete(conversationId)
    }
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

  /** Main reports presentation changes or retires a destroyed target. */
  setTargetVisible(event: BrowserHarnessPreviewVisibility): void {
    const entry = event?.conversationId ? this.entries.get(event.conversationId) : undefined
    if (!entry || entry.frame.requestId !== event.requestId || entry.frame.turnId !== event.turnId) return
    const tile = entry.tiles.find((candidate) => candidate.targetWebContentsId === event.targetWebContentsId)
    if (!tile) return
    if (event.targetClosed) {
      const closed = this.closedTargets.get(event.conversationId) ?? { turn: turnKey(event), targets: new Set<number>() }
      closed.targets.add(event.targetWebContentsId)
      this.closedTargets.set(event.conversationId, closed)
      const tiles = entry.tiles.filter(candidate => candidate !== tile)
      if (tiles.length) {
        const frame = tiles.reduce((latest, candidate) => candidate.sequence > latest.sequence ? candidate : latest)
        this.entries.set(event.conversationId, { ...entry, tiles, frame })
      } else {
        this.clearLinger(event.conversationId)
        this.entries.delete(event.conversationId)
      }
      this.emit()
      return
    }
    if (tile.targetVisible === event.targetVisible) return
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
  notifyPresentationChanged = (): void => { this.emit() }

  reset(): void {
    for (const timer of this.lingerTimers.values()) clearTimeout(timer)
    this.lingerTimers.clear()
    this.entries.clear()
    this.dismissedTurns.clear()
    this.closedTargets.clear()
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
let resumeGate: PreviewResumeGate | null = null
let resumeConversation: string | null = null

/** Subscribe the window's preview stream once; safe to call from every chat surface. */
export function installAgentBrowserPreviewBridge(store = agentBrowserPreviewStore): void {
  if (installed) return
  const api = typeof window === 'undefined' ? undefined : window.browserShell?.browserHarnessPreview
  if (!api) return
  installed = true
  // Only the full-page shim exposes resumeVisibility. Sidechat is unchanged.
  if (api.resumeVisibility && typeof document !== 'undefined') {
    const query = api.resumeVisibility
    const style = document.createElement('style')
    style.textContent = 'html[data-agent-preview-suspended] [data-agent-browser-pip-layer]{visibility:hidden!important}'
    document.head.append(style)
    resumeGate = new PreviewResumeGate({
      read: () => {
        const conversationId = resumeConversation
        const entry = store.get(conversationId)
        return entry && conversationId && !entry.ended ? { conversationId, requestId: entry.frame.requestId, turnId: entry.frame.turnId,
          targets: entry.tiles.map(tile => tile.targetWebContentsId).sort((a, b) => a - b) } : null
      },
      query,
      apply: (identity, response) => {
        for (const target of response.targets) if (target.targetVisible !== null) store.setTargetVisible({ ...identity, ...target, targetVisible: target.targetVisible })
      },
      changed: blocked => {
        if (blocked) {
          document.documentElement.setAttribute('data-agent-preview-suspended', '')
          store.notifyPresentationChanged()
        } else {
          // Commit the fresh tile projection before lifting the DOM shield.
          flushSync(() => store.notifyPresentationChanged())
          document.documentElement.removeAttribute('data-agent-preview-suspended')
        }
      },
    })
    const visibility = () => resumeGate?.setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', () => resumeGate?.setVisible(false))
    window.addEventListener('pageshow', visibility)
    visibility()
  }
  api.onFrame((frame) => {
    store.pushFrame(frame)
    // Normal live screenshot updates need no document-resume barrier.
    resumeGate?.identityChanged()
  })
  api.onEnd((event) => { store.endTurn(event); if (resumeGate?.blocked) resumeGate.refresh() })
  api.onVisibility?.((event) => { store.setTargetVisible(event); if (resumeGate?.blocked) resumeGate.refresh() })
}

export function useAgentBrowserPreview(conversationId: string | null | undefined): {
  entry: AgentBrowserPreviewEntry | null
  dismissed: boolean
  suspended: boolean
} {
  React.useLayoutEffect(() => {
    installAgentBrowserPreviewBridge()
    if (!resumeGate) return undefined
    resumeConversation = conversationId ?? null
    resumeGate.refresh()
    return () => { resumeConversation = null; resumeGate?.refresh() }
  }, [conversationId])
  React.useSyncExternalStore(agentBrowserPreviewStore.subscribe, agentBrowserPreviewStore.getVersion)
  return {
    entry: agentBrowserPreviewStore.get(conversationId),
    dismissed: agentBrowserPreviewStore.isDismissed(conversationId),
    suspended: Boolean(resumeGate?.blocked),
  }
}
