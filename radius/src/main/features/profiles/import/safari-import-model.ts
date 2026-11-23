// Adapted from Ardia's Apache-2.0 SafariDirect/SafariExport models.
// Copyright 2026 Mantra Patel. Reference: 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius changes: explicit consent, source identity, per-kind outcomes; no engine code.
import type { BrowserImportSurface, BrowserShellProfileImportStores } from '@shared/profiles/contracts'
import type { ImportedPasswordEntry } from './browser-secret-import'

export type SafariImportKind = BrowserImportSurface
export type SafariReadOptions = {
  stores: BrowserShellProfileImportStores
  signal?: AbortSignal
}
export type SafariImportWarning = {
  kind: SafariImportKind
  code: 'missing' | 'unreadable' | 'unsupported' | 'invalid-record' | 'ambiguous-profile'
  message: string
  sourceId?: string
  count?: number
}
export type SafariBookmarkNode = {
  type: 'folder'
  title: string
  children: SafariBookmarkNode[]
  sourceId?: string
  role?: 'root' | 'toolbar' | 'menu' | 'readingList' | 'other' | 'mobile'
  dateAdded?: number
} | {
  type: 'bookmark'
  title: string
  url: string
  sourceId?: string
  dateAdded?: number
}
export type SafariHistoryEntry = {
  url: string
  title?: string
  visitTime?: number
  visitCount?: number
  sourceId?: string
}
export type SafariImportedTab = {
  sourceId: string
  url: string
  title: string
  windowIndex: number
  sourceIndex: number
  active: boolean
  pinned: boolean
}
export type SafariSourceProfile = {
  sourceId: string
  name?: string
  sourcePath: string
  bookmarks: SafariBookmarkNode[]
  history: SafariHistoryEntry[]
  tabs: SafariImportedTab[]
  extensions: string[]
  /** Named/nested export credential files retain their own source identity. */
  passwords?: ImportedPasswordEntry[]
}
export type SafariImportData = {
  sourceId: string
  profiles: SafariSourceProfile[]
  /** Export-global data must only be applied to an explicitly chosen destination. */
  bookmarks: SafariBookmarkNode[]
  passwords: ImportedPasswordEntry[]
  warnings: SafariImportWarning[]
}
export function safariWebUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
}
export function safariRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export function safariArray(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
export function safariCheckCancelled(signal?: AbortSignal): void { signal?.throwIfAborted() }
