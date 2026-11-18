import type { ExtractedBookmarkNode, ExtractedTab, ExtractedTabGroup, ExtractedTabsSnapshot, ProfileExtractorWarning } from './types.js'

export type ChromiumReadStatus = 'complete' | 'partial' | 'missing' | 'locked' | 'unsupported' | 'error'

/** A discovered file is not an imported store. Consumers must preserve partial/error outcomes. */
export type ChromiumReadResult<T> = {
  status: ChromiumReadStatus
  value: T
  warnings: ProfileExtractorWarning[]
  sourcePath?: string
}

export type ChromiumSessionReadOptions = {
  /** Stable profile identity, not a display name or URL. Defaults to the explicit profile path. */
  sourceIdentity?: string
  sourcePath?: string
  maxBytes?: number
  /**
   * Decrypt one v5 record; null/throw means failure. Never reads keys itself.
   * Source CBC records are not authenticated: the provider must check cipher framing/padding,
   * and this reader additionally checks SNSS command framing and the completion marker.
   */
  decryptRecord?: (ciphertext: Buffer, context: { sourcePath?: string; recordIndex: number }) => Buffer | null
}

export type ChromiumSessionTab = ExtractedTab & {
  navigationHistory?: { activeIndex: number; entries: Array<{ url: string; title?: string }> }
  metadata?: Record<string, unknown>
}

export type ChromiumSessionGroup = ExtractedTabGroup & { color?: string; metadata?: Record<string, unknown> }

export type ChromiumSessionSnapshot = Omit<ExtractedTabsSnapshot, 'tabs' | 'groups'> & {
  tabs: ChromiumSessionTab[]
  groups: ChromiumSessionGroup[]
  /** Source order is the first occurrence in the session command stream. */
  windows: Array<{ id: string; sourceId: number; type?: number; selectedTabIndex?: number; active: boolean }>
}

export type ChromiumSessionFile = {
  path: string
  kind: 'session' | 'legacy-current' | 'legacy-last'
  encrypted: boolean
  /** Decimal string: Chromium timestamps exceed Number.MAX_SAFE_INTEGER. */
  timestamp?: string
}

export type ChromiumBookmarkNode = ExtractedBookmarkNode & {
  role?: 'toolbar' | 'other' | 'mobile' | 'custom'
  metadata?: Record<string, unknown>
}

export type ChromiumBookmarkReadOptions = { sourceIdentity?: string; maxBytes?: number }

export type ChromiumDataFile = {
  path: string
  kind: 'history' | 'passwords' | 'cookies' | 'autofill' | 'favicons' | 'bookmarks'
  store: 'profile' | 'account' | 'legacy'
  /** Read-only inventory only; SQLite stores require a consistent snapshot including WAL. */
  companionPaths: string[]
}
