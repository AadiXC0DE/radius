import { isNewtabUrl, toUserFacingInternalPageUrl } from '@shared/internal-pages/urls'
import type { BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Bootstrap creates a tab, leaf layout and Radius metadata even in an unused
 * Space. Preserve actual background work, but do not persist that placeholder. */
export function preparedSpaceHasContent(snapshot: BrowserShellTabSessionSnapshot, newtabOverride?: string): boolean {
  if (snapshot.groups.length || snapshot.tabs.length > 1 || snapshot.layout?.slots.some(slot => slot.root.kind === 'split')) return true
  return snapshot.tabs.some(tab => {
    const radius = record(record(tab.metadata)?.radius)
    const extras = record(radius?.tabExtras)
    if (record(radius?.chat)?.conversationId || extras?.projectPath || extras?.persistenceRootPath || extras?.workspaceId) return true
    if (tab.pinned || tab.groupId || tab.muted || (tab.navigationHistory?.entries.length ?? 0) > 1) return true
    const url = toUserFacingInternalPageUrl(tab.url)
    return url !== 'about:blank' && !isNewtabUrl(url) && tab.url !== newtabOverride
  })
}
