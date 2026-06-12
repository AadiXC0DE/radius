import type { AgentMemoryCitation, AgentMemoryCitationEntry, CanonicalSolAgentEvent } from '@inspector/chat-core'

import { openAgentChatDatabase } from '../chat/chat-sqlite.ts'
import { solMemoryRoot } from './memory-config.ts'
import { SolMemoryStore } from './memory-sqlite.ts'

const COMPLETE_MEMORY_CITATION_BLOCK_RE = /<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g
const MEMORY_CITATION_STRIP_RE = /(?:\r?\n)?<oai-mem-citation>[\s\S]*?(?:<\/oai-mem-citation>|$)/g

export function stripMemoryCitationBlocks(text: string): string {
  if (!text.includes('<oai-mem-citation>')) return text
  return text.replace(MEMORY_CITATION_STRIP_RE, '').trimEnd()
}

export function extractMemoryThreadIds(text: string): string[] {
  const ids = new Set<string>()
  for (const blockMatch of text.matchAll(COMPLETE_MEMORY_CITATION_BLOCK_RE)) {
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

export function parseMemoryCitationEntries(text: string): AgentMemoryCitationEntry[] {
  const entries: AgentMemoryCitationEntry[] = []
  for (const blockMatch of text.matchAll(COMPLETE_MEMORY_CITATION_BLOCK_RE)) {
    const block = blockMatch[0]
    const entriesSection = /<citation_entries>\s*([\s\S]*?)\s*<\/citation_entries>/m.exec(block)?.[1] ?? ''
    for (const line of entriesSection.split(/\r?\n/)) {
      const entry = parseMemoryCitationEntry(line)
      if (entry) entries.push(entry)
    }
  }
  return entries
}

function parseMemoryCitationEntry(line: string): AgentMemoryCitationEntry | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  const match = /^(.*)\|note=\[(.*)\](?:\s+thread_id=[A-Za-z0-9:_-]+)?$/.exec(trimmed)
  if (!match) return null

  const location = match[1].trim()
  const note = match[2].trim()
  const rangeIndex = location.lastIndexOf(':')
  if (rangeIndex < 0) return null

  const path = location.slice(0, rangeIndex).trim()
  const lineRange = location.slice(rangeIndex + 1).trim()
  const [rawStart, rawEnd] = lineRange.split('-', 2)
  const lineStart = Number.parseInt(rawStart, 10)
  const lineEnd = Number.parseInt(rawEnd, 10)
  if (!path || !Number.isFinite(lineStart) || !Number.isFinite(lineEnd)) return null

  return {
    path,
    lineStart,
    lineEnd,
    note,
  }
}

export function extractMemoryCitation(text: string): AgentMemoryCitation | undefined {
  const entries = parseMemoryCitationEntries(text)
  const threadIds = extractMemoryThreadIds(text)
  if (entries.length === 0 && threadIds.length === 0) return undefined
  return {
    entries,
    threadIds,
    basePath: solMemoryRoot(),
  }
}

export function splitMemoryCitationFromText(text: string): {
  text: string
  threadIds: string[]
  memoryCitation?: AgentMemoryCitation
} {
  const memoryCitation = extractMemoryCitation(text)
  return {
    text: stripMemoryCitationBlocks(text),
    threadIds: memoryCitation?.threadIds ?? [],
    ...(memoryCitation ? { memoryCitation } : {}),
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
