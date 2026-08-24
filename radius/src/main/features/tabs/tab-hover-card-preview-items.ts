import type {
  TabHoverCardShowRequest,
  TabHoverCardUpdateRequest,
} from '@shared/tab-hover-card/contracts'

type TabHoverCardPreviewItem = NonNullable<TabHoverCardShowRequest['items']>[number]

function normalizeDiffStats(item: TabHoverCardPreviewItem) {
  const diffStats = item?.diffStats
  if (!diffStats) return undefined
  return {
    additions: Math.max(0, Number(diffStats.additions) || 0),
    deletions: Math.max(0, Number(diffStats.deletions) || 0),
  }
}

export function normalizeTabHoverCardPreviewItemsForMain(
  items: TabHoverCardShowRequest['items'] | TabHoverCardUpdateRequest['items'] | undefined,
) {
  if (!Array.isArray(items)) return undefined
  return items
    .map((item) => {
      const diffStats = normalizeDiffStats(item)
      return {
        title: String(item?.title ?? ''),
        url: String(item?.url ?? ''),
        host: typeof item?.host === 'string' ? item.host : '',
        symbolName: typeof item?.symbolName === 'string' ? item.symbolName : '',
        hostIconName: item?.hostIconName === 'git-branch' ? item.hostIconName : undefined,
        ...(diffStats ? { diffStats } : {}),
      }
    })
    .filter((item) => (
      item.title.length > 0 ||
      item.url.length > 0 ||
      item.host.length > 0 ||
      item.symbolName.length > 0 ||
      Boolean(item.hostIconName) ||
      Boolean(item.diffStats)
    ))
}
