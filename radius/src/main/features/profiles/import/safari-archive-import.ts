import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'

import { session } from 'electron'
import type { Session } from 'electron'

import type {
  BrowserImportSurface,
  BrowserShellProfileImportStores,
  BrowserShellProfileRecord,
} from '@shared/profiles/contracts'

import {
  importPasswordEntriesToProfile,
  type ImportedPasswordEntry,
} from './browser-secret-import'
import {
  captureBrowserImportFailure,
  captureBrowserImportStage,
  type BrowserImportTelemetryStage,
} from '@main/lib/observability/browser-import-sentry-adapter'

type SafariBookmarkFolder = {
  type: 'folder'
  title: string
  children: SafariBookmarkNode[]
}

type SafariBookmarkLink = {
  type: 'bookmark'
  title: string
  url: string
}

type SafariBookmarkNode = SafariBookmarkFolder | SafariBookmarkLink

type SafariHistoryEntry = {
  url: string
  title?: string
  visitTime?: number
}

type SafariArchiveData = {
  bookmarks: SafariBookmarkNode[]
  history: SafariHistoryEntry[]
  passwords: ImportedPasswordEntry[]
  warnings: string[]
}

type SessionStoreImportCounts = {
  imported: number
  skipped: number
  warnings: string[]
}

type ElectronImportResult = {
  success?: boolean
  imported?: string[]
  counts?: Record<string, number>
  skipped?: Array<{
    surface?: string
    reason?: string
    count?: number
  }>
  warnings?: string[]
}

type SafariImportSession = Session & {
  importBookmarks?: (
    tree: SafariBookmarkNode | SafariBookmarkNode[],
    options?: { parentId?: string },
  ) => Promise<ElectronImportResult>
  importHistory?: (
    entries: SafariHistoryEntry[],
    options?: Record<string, unknown>,
  ) => Promise<ElectronImportResult>
  flushProfileStores?: () => Promise<void>
  _flushHistoryForTesting?: () => Promise<void>
}

export type SafariArchiveImportResult = {
  imported: BrowserImportSurface[]
  counts: Partial<Record<BrowserImportSurface, number>>
  warnings: string[]
}

const UNZIP_CLI_CANDIDATES = ['/usr/bin/unzip', 'unzip']
const HISTORY_CHUNK_SIZE = 250
const SAFARI_BOOKMARK_IMPORT_ROOT_TITLE = 'Imported From Safari'

function runUnzip(args: string[], maxBuffer = 256 * 1024 * 1024): string {
  let lastError: unknown = null
  for (const unzipPath of UNZIP_CLI_CANDIDATES) {
    if (unzipPath.startsWith('/') && !existsSync(unzipPath)) continue
    try {
      return execFileSync(unzipPath, args, {
        encoding: 'utf8',
        maxBuffer,
      })
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`Could not read Safari export archive with unzip. ${lastError instanceof Error ? lastError.message : String(lastError)}`.trim())
}

function listArchiveEntries(archivePath: string): string[] {
  return runUnzip(['-Z1', archivePath])
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.endsWith('/') && !entry.startsWith('__MACOSX/'))
}

function findArchiveEntry(entries: readonly string[], fileName: string): string | null {
  return entries.find((entry) => basename(entry) === fileName) ?? null
}

function readArchiveText(archivePath: string, entry: string): string {
  return runUnzip(['-p', archivePath, entry])
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function stripHtml(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function parseBookmarksHtml(html: string): SafariBookmarkNode[] {
  const root: SafariBookmarkFolder = { type: 'folder', title: 'Root', children: [] }
  const stack: SafariBookmarkFolder[] = [root]
  let pendingFolder: SafariBookmarkFolder | null = null

  for (const line of html.split(/\r?\n/)) {
    const h3 = line.match(/<H3\b[^>]*>([\s\S]*?)<\/H3>/i)
    if (h3) {
      const title = stripHtml(h3[1]) || 'Folder'
      const folder: SafariBookmarkFolder = { type: 'folder', title, children: [] }
      stack[stack.length - 1].children.push(folder)
      pendingFolder = folder
      continue
    }

    if (/<DL\b/i.test(line) && pendingFolder) {
      stack.push(pendingFolder)
      pendingFolder = null
      continue
    }

    if (/<\/DL>/i.test(line)) {
      if (stack.length > 1) stack.pop()
      pendingFolder = null
      continue
    }

    const anchor = line.match(/<A\b[^>]*\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/A>/i)
    if (!anchor) continue

    const url = decodeHtmlEntities(anchor[1] ?? anchor[2] ?? anchor[3] ?? '')
    if (!isHttpUrl(url)) continue
    const title = stripHtml(anchor[4]) || url
    stack[stack.length - 1].children.push({
      type: 'bookmark',
      title,
      url,
    })
  }

  return root.children
}

function safariTimeUsecToUnixMs(value: unknown): number | undefined {
  const usec = Number(value)
  if (!Number.isFinite(usec) || usec <= 0) return undefined
  return Math.floor(usec / 1000)
}

function parseHistoryJson(json: string): SafariHistoryEntry[] {
  const parsed = JSON.parse(json) as { history?: Array<Record<string, unknown>> }
  if (!Array.isArray(parsed.history)) return []
  return parsed.history
    .map((entry) => {
      const url = String(entry.url ?? '')
      return {
        url,
        title: typeof entry.title === 'string' ? entry.title : undefined,
        visitTime: safariTimeUsecToUnixMs(entry.time_usec),
      }
    })
    .filter((entry) => isHttpUrl(entry.url))
}

function parseCsv(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''))
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }

  row.push(field.replace(/\r$/, ''))
  if (row.some((value) => value.length > 0)) rows.push(row)
  return rows
}

function parsePasswordsCsv(csv: string): ImportedPasswordEntry[] {
  const rows = parseCsv(csv.replace(/^\uFEFF/, ''))
  const [headers, ...records] = rows
  if (!headers) return []
  const headerIndexes = new Map(headers.map((header, index) => [header.trim().toLowerCase(), index]))
  const urlIndex = headerIndexes.get('url') ?? -1
  const usernameIndex = headerIndexes.get('username') ?? -1
  const passwordIndex = headerIndexes.get('password') ?? -1
  if (urlIndex < 0 || passwordIndex < 0) return []

  return records
    .map((record) => ({
      origin: record[urlIndex]?.trim() ?? '',
      username: usernameIndex >= 0 ? record[usernameIndex]?.trim() ?? '' : '',
      password: record[passwordIndex] ?? '',
    }))
    .filter((entry) => isHttpUrl(entry.origin) && entry.password.length > 0)
}

function countBookmarkLinks(nodes: readonly SafariBookmarkNode[]): number {
  let count = 0
  for (const node of nodes) {
    if (node.type === 'bookmark') {
      count += 1
    } else {
      count += countBookmarkLinks(node.children)
    }
  }
  return count
}

function readSafariArchive(archivePath: string): SafariArchiveData {
  if (!existsSync(archivePath)) {
    throw new Error(`Safari export archive was not found at ${archivePath}.`)
  }

  const entries = listArchiveEntries(archivePath)
  const warnings: string[] = []

  const bookmarksEntry = findArchiveEntry(entries, 'Bookmarks.html')
  const historyEntry = findArchiveEntry(entries, 'History.json')
  const passwordsEntry = findArchiveEntry(entries, 'Passwords.csv')

  let bookmarks: SafariBookmarkNode[] = []
  let history: SafariHistoryEntry[] = []
  let passwords: ImportedPasswordEntry[] = []

  if (bookmarksEntry) {
    bookmarks = parseBookmarksHtml(readArchiveText(archivePath, bookmarksEntry))
  } else {
    warnings.push('Safari export did not include Bookmarks.html.')
  }

  if (historyEntry) {
    history = parseHistoryJson(readArchiveText(archivePath, historyEntry))
  } else {
    warnings.push('Safari export did not include History.json.')
  }

  if (passwordsEntry) {
    passwords = parsePasswordsCsv(readArchiveText(archivePath, passwordsEntry))
  } else {
    warnings.push('Safari export did not include Passwords.csv.')
  }

  return {
    bookmarks,
    history,
    passwords,
    warnings,
  }
}

function importResultCount(result: ElectronImportResult | undefined, surface: string): number {
  const value = Number(result?.counts?.[surface] ?? 0)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function importResultSkippedCount(result: ElectronImportResult | undefined, surface: BrowserImportSurface): number {
  if (!Array.isArray(result?.skipped)) return 0
  return result.skipped
    .filter((entry) => entry.surface === surface)
    .reduce((total, entry) => total + Math.max(1, Number(entry.count ?? 1)), 0)
}

function importResultWarnings(result: ElectronImportResult | undefined, fallback: string): string[] {
  const warnings = Array.isArray(result?.warnings) ? [...result.warnings] : []
  if (result?.success === false && warnings.length === 0) {
    warnings.push(fallback)
  }
  return warnings
}

async function importBookmarksWithSession(
  browserSession: SafariImportSession,
  bookmarks: readonly SafariBookmarkNode[],
): Promise<SessionStoreImportCounts> {
  if (bookmarks.length === 0) return { imported: 0, skipped: 0, warnings: [] }
  if (typeof browserSession.importBookmarks !== 'function') {
    throw new Error('This Electron build does not expose session.importBookmarks(); Safari bookmarks were skipped.')
  }

  const requested = countBookmarkLinks(bookmarks)
  const result = await browserSession.importBookmarks([{
    type: 'folder',
    title: SAFARI_BOOKMARK_IMPORT_ROOT_TITLE,
    children: [...bookmarks],
  }])
  const skipped = importResultSkippedCount(result, 'bookmarks')
  const nativeImported = importResultCount(result, 'bookmarkUrls') || importResultCount(result, 'bookmarks')
  const imported = result.imported?.includes('bookmarks') || nativeImported > 0
    ? Math.min(requested, nativeImported || Math.max(0, requested - skipped))
    : 0
  return {
    imported,
    skipped,
    warnings: importResultWarnings(result, 'Safari bookmarks could not be written to the Radius profile.'),
  }
}

async function importHistoryChunkWithSession(
  browserSession: SafariImportSession,
  entries: readonly SafariHistoryEntry[],
): Promise<SessionStoreImportCounts> {
  if (typeof browserSession.importHistory !== 'function') {
    throw new Error('This Electron build does not expose session.importHistory(); Safari history was skipped.')
  }

  const result = await browserSession.importHistory([...entries])
  const skipped = importResultSkippedCount(result, 'history')
  const nativeImported = importResultCount(result, 'history')
  const imported = result.imported?.includes('history') || nativeImported > 0
    ? nativeImported || Math.max(0, entries.length - skipped)
    : 0
  return {
    imported,
    skipped,
    warnings: importResultWarnings(result, 'Safari history could not be written to the Radius profile.'),
  }
}

async function importHistoryWithSession(
  browserSession: SafariImportSession,
  history: readonly SafariHistoryEntry[],
): Promise<SessionStoreImportCounts> {
  let imported = 0
  let skipped = 0
  const warnings: string[] = []
  for (let index = 0; index < history.length; index += HISTORY_CHUNK_SIZE) {
    const result = await importHistoryChunkWithSession(browserSession, history.slice(index, index + HISTORY_CHUNK_SIZE))
    imported += result.imported
    skipped += result.skipped
    warnings.push(...result.warnings)
  }
  return { imported, skipped, warnings }
}

async function flushProfileStores(profile: BrowserShellProfileRecord): Promise<void> {
  const browserSession = session.fromPartition(profile.partition) as SafariImportSession
  if (typeof browserSession.flushProfileStores === 'function') {
    await browserSession.flushProfileStores()
  } else {
    await browserSession._flushHistoryForTesting?.()
    browserSession.flushStorageData?.()
  }
}

async function importSessionStores(options: {
  profile: BrowserShellProfileRecord
  stores: BrowserShellProfileImportStores
  bookmarks: SafariBookmarkNode[]
  history: SafariHistoryEntry[]
}): Promise<SafariArchiveImportResult> {
  const imported: BrowserImportSurface[] = []
  const counts: Partial<Record<BrowserImportSurface, number>> = {}
  const warnings: string[] = []
  const wantsBookmarks = options.stores.bookmarks === true
  const wantsHistory = options.stores.history === true
  const hasBookmarks = wantsBookmarks && options.bookmarks.length > 0
  const hasHistory = wantsHistory && options.history.length > 0
  if (wantsBookmarks && !hasBookmarks) counts.bookmarks = 0
  if (wantsHistory && !hasHistory) counts.history = 0

  if (!wantsBookmarks && !wantsHistory) {
    return { imported, counts, warnings }
  }
  if (!hasBookmarks && !hasHistory) {
    return { imported, counts, warnings }
  }

  let stage: BrowserImportTelemetryStage = hasBookmarks ? 'bookmarks-import' : 'history-import'
  try {
    const browserSession = session.fromPartition(options.profile.partition) as SafariImportSession
    if (hasBookmarks) {
      stage = 'bookmarks-import'
      captureBrowserImportStage('safari', stage, options.stores, { itemCount: countBookmarkLinks(options.bookmarks) })
      const result = await importBookmarksWithSession(browserSession, options.bookmarks)
      counts.bookmarks = result.imported
      if (result.imported > 0) imported.push('bookmarks')
      if (result.skipped > 0) warnings.push(`${result.skipped} Safari bookmarks were skipped.`)
      warnings.push(...result.warnings)
    }
    if (hasHistory) {
      stage = 'history-import'
      captureBrowserImportStage('safari', stage, options.stores, { itemCount: options.history.length })
      const result = await importHistoryWithSession(browserSession, options.history)
      counts.history = result.imported
      if (result.imported > 0) imported.push('history')
      if (result.skipped > 0) warnings.push(`${result.skipped} Safari history entries were skipped.`)
      warnings.push(...result.warnings)
    }
    stage = 'profile-stores-flush'
    captureBrowserImportStage('safari', stage, options.stores)
    await flushProfileStores(options.profile)
  } catch (error) {
    captureBrowserImportFailure('safari', stage, options.stores, error)
    if (wantsBookmarks) counts.bookmarks = 0
    if (wantsHistory) counts.history = 0
    warnings.push(error instanceof Error ? error.message : String(error))
  }

  return { imported, counts, warnings }
}

export async function importSafariArchiveToProfile(options: {
  archivePath: string
  profile: BrowserShellProfileRecord
  stores: BrowserShellProfileImportStores
}): Promise<SafariArchiveImportResult> {
  captureBrowserImportStage('safari', 'archive-read', options.stores)
  let archive: SafariArchiveData
  try {
    archive = readSafariArchive(options.archivePath)
  } catch (error) {
    captureBrowserImportFailure('safari', 'archive-read', options.stores, error, {
      sensitivePaths: [options.archivePath],
    })
    throw error
  }
  const imported: BrowserImportSurface[] = []
  const counts: Partial<Record<BrowserImportSurface, number>> = {}
  const warnings = [...archive.warnings]

  const sessionStoreResult = await importSessionStores({
    profile: options.profile,
    stores: options.stores,
    bookmarks: archive.bookmarks,
    history: archive.history,
  })
  imported.push(...sessionStoreResult.imported)
  Object.assign(counts, sessionStoreResult.counts)
  warnings.push(...sessionStoreResult.warnings)

  if (options.stores.passwords === true) {
    captureBrowserImportStage('safari', 'passwords-import', options.stores, { itemCount: archive.passwords.length })
    try {
      const result = await importPasswordEntriesToProfile(options.profile, archive.passwords)
      counts.passwords = result.importedCount
      if (result.importedCount > 0) imported.push('passwords')
      warnings.push(...result.warnings)
    } catch (error) {
      captureBrowserImportFailure('safari', 'passwords-import', options.stores, error, {
        sensitivePaths: [options.archivePath],
      })
      counts.passwords = 0
      warnings.push(error instanceof Error ? error.message : String(error))
    }
  }

  if (options.stores.bookmarks === true && archive.bookmarks.length > 0 && !('bookmarks' in counts)) {
    counts.bookmarks = countBookmarkLinks(archive.bookmarks)
  }
  if (options.stores.history === true && archive.history.length > 0 && !('history' in counts)) {
    counts.history = archive.history.length
  }

  return {
    imported: [...new Set(imported)],
    counts,
    warnings,
  }
}
