import type { BrowserTabFaviconStatus, BrowserTabFaviconTheme } from './chat-page-favicon'

export type { BrowserTabFaviconStatus, BrowserTabFaviconTheme } from './chat-page-favicon'

export type BrowserTabDisplayTitleSource = 'chat' | 'diff' | 'file' | 'terminal' | 'user'

export type BrowserTabDisplayMetadata = {
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  faviconOverride?: string | null
  faviconStatus?: BrowserTabFaviconStatus | null
  faviconBadgeColor?: string | null
  faviconTheme?: BrowserTabFaviconTheme | null
  hoverPreviewText?: string | null
  diffStats?: {
    additions: number
    deletions: number
  } | null
}
