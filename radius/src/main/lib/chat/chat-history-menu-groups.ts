import type { BrowserShellChatConversationIndexEntry } from '@shared/chat/history-contracts'

export type ChatHistoryDateGroup = {
  dayTimestamp: number
  entries: BrowserShellChatConversationIndexEntry[]
}

function localDayTimestamp(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * The recent-chat index is activity-sorted, but the archive is labelled by
 * creation date. Group first, then sort the calendar days explicitly so a
 * recently reopened old chat cannot move its older date group above newer
 * creation dates. Entry order within a day remains recent-activity order.
 */
export function groupChatHistoryEntriesByCreatedDate(
  entries: readonly BrowserShellChatConversationIndexEntry[],
): ChatHistoryDateGroup[] {
  const groupedEntries = new Map<number, BrowserShellChatConversationIndexEntry[]>()
  for (const entry of entries) {
    const dayTimestamp = localDayTimestamp(entry.createdAt)
    groupedEntries.set(dayTimestamp, [...(groupedEntries.get(dayTimestamp) ?? []), entry])
  }

  return Array.from(groupedEntries, ([dayTimestamp, grouped]) => ({
    dayTimestamp,
    entries: grouped,
  })).sort((left, right) => right.dayTimestamp - left.dayTimestamp)
}
