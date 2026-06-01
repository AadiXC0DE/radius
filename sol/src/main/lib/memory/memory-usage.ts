import type { CanonicalSolAgentEvent } from '@inspector/chat-core'

import { openAgentChatDatabase } from '../chat/chat-sqlite.ts'
import { SolMemoryStore } from './memory-sqlite.ts'

const MEMORY_CITATION_BLOCK_RE = /<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g

export function stripMemoryCitationBlocks(text: string): string {
  return text.replace(MEMORY_CITATION_BLOCK_RE, '').trimEnd()
}

export function extractMemoryThreadIds(text: string): string[] {
  const ids = new Set<string>()
  for (const blockMatch of text.matchAll(MEMORY_CITATION_BLOCK_RE)) {
    const block = blockMatch[0]
    const rolloutSection = /<rollout_ids>\s*([\s\S]*?)\s*<\/rollout_ids>/m.exec(block)?.[1] ?? ''
    for (const line of rolloutSection.split(/\r?\n/)) {
      const id = line.trim()
      if (id) ids.add(id)
    }

    const entriesSection = /<citation_entries>\s*([\s\S]*?)\s*<\/citation_entries>/m.exec(block)?.[1] ?? ''
    for (const match of entriesSection.matchAll(/thread_id=([A-Za-z0-9:_-]+)/g)) {
      ids.add(match[1])
    }
  }
  return Array.from(ids)
}

export function splitMemoryCitationFromText(text: string): {
  text: string
  threadIds: string[]
} {
  return {
    text: stripMemoryCitationBlocks(text),
    threadIds: extractMemoryThreadIds(text),
  }
}

export function recordMemoryUsageFromCanonicalEvents(events: CanonicalSolAgentEvent[]): void {
  const threadIds = events.flatMap((event) => {
    if (event.kind !== 'message.completed') return []
    const raw = event.raw
    if (!raw || typeof raw !== 'object') return []
    const ids = (raw as { __memoryThreadIds?: unknown }).__memoryThreadIds
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
  })
  if (threadIds.length === 0) return
  try {
    const store = new SolMemoryStore(openAgentChatDatabase())
    store.recordStage1OutputUsage(threadIds)
  } catch (error) {
    console.warn('[sol-memory] failed to record memory usage', error)
  }
}
