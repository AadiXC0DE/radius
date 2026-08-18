/**
 * Per-conversation `SourcesController` registry. The Pi chat pipeline
 * calls `getSourcesController(conversationId)` so each chat thread has
 * its own citation-id space; renderer-side citation hydration looks up
 * the same conversation after content-fetch events are applied.
 *
 * In-memory by default; Phase 9 wires SQLite persistence via
 * `chat-persistence`.
 */

import {
  SourcesController,
  type SourceRecord,
} from './sources-controller.ts'

const byConversationId = new Map<string, SourcesController>()

export function getSourcesController(conversationId: string): SourcesController {
  let ctrl = byConversationId.get(conversationId)
  if (!ctrl) {
    ctrl = new SourcesController()
    byConversationId.set(conversationId, ctrl)
  }
  return ctrl
}

export function setSourcesController(conversationId: string, controller: SourcesController): void {
  byConversationId.set(conversationId, controller)
}

export function dropSourcesController(conversationId: string): void {
  byConversationId.delete(conversationId)
}

export function snapshotSources(conversationId: string): SourceRecord[] {
  return byConversationId.get(conversationId)?.toJSON() ?? []
}

export function clearAllSources(): void {
  byConversationId.clear()
}
