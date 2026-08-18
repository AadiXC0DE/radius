import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellChatConversationIndexEntry } from '../../src/shared/chat/history-contracts'
import { groupChatHistoryEntriesByCreatedDate } from '../../src/main/lib/chat/chat-history-menu-groups'

function entry(
  conversationId: string,
  createdAt: number,
  updatedAt: number,
): BrowserShellChatConversationIndexEntry {
  return {
    conversationId,
    sessionId: conversationId,
    scopeId: 'no-project:default',
    persistenceRootPath: 'no-project:default',
    label: conversationId,
    createdAt,
    updatedAt,
    lastUsedAt: updatedAt,
    lastMessageAt: updatedAt,
    workspaceKind: 'no-project',
  }
}

test('See More creation-date groups stay newest-first when activity order is mixed', () => {
  const july13Reopened = entry(
    'july-13-reopened',
    new Date(2026, 6, 13, 10).getTime(),
    new Date(2026, 6, 20, 18).getTime(),
  )
  const july20 = entry(
    'july-20',
    new Date(2026, 6, 20, 9).getTime(),
    new Date(2026, 6, 20, 17).getTime(),
  )
  const july19Late = entry(
    'july-19-late',
    new Date(2026, 6, 19, 20).getTime(),
    new Date(2026, 6, 20, 16).getTime(),
  )
  const july19Early = entry(
    'july-19-early',
    new Date(2026, 6, 19, 8).getTime(),
    new Date(2026, 6, 19, 12).getTime(),
  )

  // This is the durable index's updatedAt-desc order after the old chat was
  // reopened. The archive must not inherit this order for its date headings.
  const groups = groupChatHistoryEntriesByCreatedDate([
    july13Reopened,
    july20,
    july19Late,
    july19Early,
  ])

  assert.deepEqual(
    groups.map((group) => new Date(group.dayTimestamp).getDate()),
    [20, 19, 13],
  )
  assert.deepEqual(
    groups[1]?.entries.map((groupedEntry) => groupedEntry.conversationId),
    ['july-19-late', 'july-19-early'],
    'entries within a date should retain the index activity order',
  )
})
