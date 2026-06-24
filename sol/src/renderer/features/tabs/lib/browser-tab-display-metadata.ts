import type { BrowserTabFaviconStatus, BrowserTabFaviconTheme } from './chat-page-favicon'

export type { BrowserTabFaviconStatus, BrowserTabFaviconTheme } from './chat-page-favicon'

export type BrowserTabDisplayTitleSource = 'chat' | 'terminal'

export type BrowserTabDisplayMetadata = {
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  faviconOverride?: string | null
  faviconStatus?: BrowserTabFaviconStatus | null
  faviconBadgeColor?: string | null
  faviconTheme?: BrowserTabFaviconTheme | null
}
