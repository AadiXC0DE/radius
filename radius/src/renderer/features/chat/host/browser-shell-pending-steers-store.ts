import type { ChatMessage } from '@inspector/contracts'
import { BrowserShellStreamingSessionService } from './browser-shell-streaming-session'

const EMPTY: readonly ChatMessage[] = Object.freeze([])
const keyFor = (scopeId: string, sessionId: string) => JSON.stringify([scopeId, sessionId])

/** Presentation of accepted user intent, separate from provider acknowledgement. */
export class BrowserShellPendingSteersStore {
  private readonly messages = new Map<string, readonly ChatMessage[]>()
  private readonly listeners = new Set<() => void>()
  private readonly watchers = new Map<string, () => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (scopeId: string, sessionId: string): readonly ChatMessage[] =>
    this.messages.get(keyFor(scopeId, sessionId)) ?? EMPTY

  project(scopeId: string, sessionId: string, confirmed: ChatMessage[]): ChatMessage[] {
    const pending = this.getSnapshot(scopeId, sessionId)
    if (!pending.length) return confirmed
    const ids = new Set(confirmed.map(message => message.metadata?.clientMessageId))
    return [...confirmed, ...pending.filter(message => !ids.has(message.metadata?.clientMessageId))]
  }

  put(scopeId: string, sessionId: string, message: ChatMessage): void {
    const key = keyFor(scopeId, sessionId)
    const current = this.getSnapshot(scopeId, sessionId)
    const id = message.metadata?.clientMessageId
    const index = current.findIndex(entry => entry.metadata?.clientMessageId === id)
    this.set(key, index < 0 ? [...current, message] : current.map((entry, i) => i === index ? message : entry))
    if (this.watchers.has(key)) return
    const unwatch = BrowserShellStreamingSessionService.subscribe(scopeId, sessionId, state => {
      const confirmedIds = new Set(state.messages.map(entry => entry.metadata?.clientMessageId))
      const pending = this.messages.get(key)
      const remaining = pending?.filter(entry => !confirmedIds.has(entry.metadata?.clientMessageId))
      if (remaining && remaining.length !== pending?.length) this.set(key, remaining)
    })
    // subscribe may synchronously reconcile a message already in the transcript.
    if (this.messages.has(key)) this.watchers.set(key, unwatch)
    else unwatch()
  }

  remove(scopeId: string, sessionId: string, clientMessageId: string): void {
    this.set(keyFor(scopeId, sessionId), this.getSnapshot(scopeId, sessionId)
      .filter(message => message.metadata?.clientMessageId !== clientMessageId))
  }

  private set(key: string, messages: readonly ChatMessage[]): void {
    if (messages.length) this.messages.set(key, messages)
    else {
      this.messages.delete(key)
      this.watchers.get(key)?.()
      this.watchers.delete(key)
    }
    for (const listener of this.listeners) listener()
  }
}

export const browserShellPendingSteersStore = new BrowserShellPendingSteersStore()
