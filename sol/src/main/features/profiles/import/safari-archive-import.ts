import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'

import { BrowserWindow, session } from 'electron'
import type { Session, WebPreferences } from 'electron'

import type {
  BrowserImportSurface,
  BrowserShellProfileImportStores,
  BrowserShellProfileRecord,
} from '@shared/profiles/contracts'

import {
  importPasswordEntriesToProfile,
  type ImportedPasswordEntry,
} from './browser-secret-import'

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

type ContentViewImportCounts = {
  imported: number
  skipped: number
}

export type SafariArchiveImportResult = {
  imported: BrowserImportSurface[]
  counts: Partial<Record<BrowserImportSurface, number>>
  warnings: string[]
}

const UNZIP_CLI_CANDIDATES = ['/usr/bin/unzip', 'unzip']
const HISTORY_CHUNK_SIZE = 250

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function createProfileContentViewWindow(profile: BrowserShellProfileRecord): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      contentviewTag: true,
      webviewTag: true,
      nodeIntegration: true,
      contextIsolation: false,
    } as WebPreferences,
  })

  const html = `
    <!doctype html>
    <html>
      <body style="margin:0;padding:0;">
        <contentview id="cv" src="about:blank" partition="${escapeAttribute(profile.partition)}" style="display:flex;width:100vw;height:100vh;"></contentview>
      </body>
    </html>
  `
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)

  for (let attempt = 0; attempt < 200; attempt += 1) {
    const ready = await window.webContents.executeJavaScript(`
      (async () => {
        const cv = document.getElementById('cv');
        if (!cv) return false;
        await Promise.race([
          cv.whenReady?.() ?? Promise.resolve(),
          new Promise((resolve) => setTimeout(resolve, 50)),
        ]);
        return Boolean(
          typeof cv.getWebContentsId === 'function' &&
          cv.getWebContentsId() > 0 &&
          cv.bookmarks &&
          cv.history
        );
      })()
    `).catch(() => false)
    if (ready) return window
    await sleep(50)
  }

  window.destroy()
  throw new Error('Timed out waiting for the Safari import contentview.')
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

async function importBookmarksWithContentView(
  window: BrowserWindow,
  bookmarks: readonly SafariBookmarkNode[],
): Promise<ContentViewImportCounts> {
  if (bookmarks.length === 0) return { imported: 0, skipped: 0 }
  return window.webContents.executeJavaScript(`
    (async () => {
      const nodes = ${safeJson(bookmarks)};
      const cv = document.getElementById('cv');
      let imported = 0;
      let skipped = 0;

      const countLinks = (items) => items.reduce((count, item) => {
        if (item.type === 'bookmark') return count + 1;
        return count + countLinks(item.children || []);
      }, 0);

      const tree = await cv.bookmarks.getTree();
      const root = Array.isArray(tree) ? tree[0] : null;
      const rootChildren = Array.isArray(root?.children) ? root.children : [];
      const bookmarkBar =
        rootChildren.find((node) => node.title === 'Bookmarks Bar') ||
        rootChildren.find((node) => /bookmark/i.test(node.title || '')) ||
        rootChildren[0];
      const parentId = bookmarkBar?.id || root?.id;
      if (!parentId) throw new Error('Could not find a bookmark root for Safari import.');

      const importRoot = await cv.bookmarks.create({
        parentId,
        title: 'Imported From Safari',
      });

      const createNode = async (node, parentId) => {
        try {
          if (node.type === 'folder') {
            const folder = await cv.bookmarks.create({
              parentId,
              title: String(node.title || 'Folder'),
            });
            for (const child of node.children || []) {
              await createNode(child, folder.id);
            }
            return;
          }

          if (!node.url) {
            skipped += 1;
            return;
          }

          await cv.bookmarks.create({
            parentId,
            title: String(node.title || node.url),
            url: String(node.url),
          });
          imported += 1;
        } catch {
          skipped += node.type === 'folder' ? countLinks(node.children || []) : 1;
        }
      };

      for (const node of nodes) {
        await createNode(node, importRoot.id);
      }
      return { imported, skipped };
    })()
  `) as Promise<ContentViewImportCounts>
}

async function importHistoryChunkWithContentView(
  window: BrowserWindow,
  entries: readonly SafariHistoryEntry[],
): Promise<ContentViewImportCounts> {
  return window.webContents.executeJavaScript(`
    (async () => {
      const entries = ${safeJson(entries)};
      const cv = document.getElementById('cv');
      let imported = 0;
      let skipped = 0;
      for (const entry of entries) {
        try {
          await cv.history.addUrl({
            url: String(entry.url),
            ...(entry.title ? { title: String(entry.title) } : {}),
            ...(Number.isFinite(entry.visitTime) ? { visitTime: entry.visitTime } : {}),
          });
          imported += 1;
        } catch {
          skipped += 1;
        }
      }
      return { imported, skipped };
    })()
  `) as Promise<ContentViewImportCounts>
}

async function importHistoryWithContentView(
  window: BrowserWindow,
  history: readonly SafariHistoryEntry[],
): Promise<ContentViewImportCounts> {
  let imported = 0
  let skipped = 0
  for (let index = 0; index < history.length; index += HISTORY_CHUNK_SIZE) {
    const result = await importHistoryChunkWithContentView(window, history.slice(index, index + HISTORY_CHUNK_SIZE))
    imported += result.imported
    skipped += result.skipped
  }
  return { imported, skipped }
}

async function flushProfileStores(profile: BrowserShellProfileRecord): Promise<void> {
  const browserSession = session.fromPartition(profile.partition) as Session & {
    _flushHistoryForTesting?: () => Promise<void>
  }
  await browserSession._flushHistoryForTesting?.()
  browserSession.flushStorageData?.()
}

async function importContentViewStores(options: {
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

  let window: BrowserWindow | null = null
  try {
    window = await createProfileContentViewWindow(options.profile)
    if (hasBookmarks) {
      const result = await importBookmarksWithContentView(window, options.bookmarks)
      counts.bookmarks = result.imported
      if (result.imported > 0) imported.push('bookmarks')
      if (result.skipped > 0) warnings.push(`${result.skipped} Safari bookmarks were skipped.`)
    }
    if (hasHistory) {
      const result = await importHistoryWithContentView(window, options.history)
      counts.history = result.imported
      if (result.imported > 0) imported.push('history')
      if (result.skipped > 0) warnings.push(`${result.skipped} Safari history entries were skipped.`)
    }
    await flushProfileStores(options.profile)
  } finally {
    window?.destroy()
  }

  return { imported, counts, warnings }
}

export async function importSafariArchiveToProfile(options: {
  archivePath: string
  profile: BrowserShellProfileRecord
  stores: BrowserShellProfileImportStores
}): Promise<SafariArchiveImportResult> {
  const archive = readSafariArchive(options.archivePath)
  const imported: BrowserImportSurface[] = []
  const counts: Partial<Record<BrowserImportSurface, number>> = {}
  const warnings = [...archive.warnings]

  try {
    const contentViewResult = await importContentViewStores({
      profile: options.profile,
      stores: options.stores,
      bookmarks: archive.bookmarks,
      history: archive.history,
    })
    imported.push(...contentViewResult.imported)
    Object.assign(counts, contentViewResult.counts)
    warnings.push(...contentViewResult.warnings)
  } catch (error) {
    if (options.stores.bookmarks === true) counts.bookmarks = 0
    if (options.stores.history === true) counts.history = 0
    warnings.push(error instanceof Error ? error.message : String(error))
  }

  if (options.stores.passwords === true) {
    try {
      const result = await importPasswordEntriesToProfile(options.profile, archive.passwords)
      counts.passwords = result.importedCount
      if (result.importedCount > 0) imported.push('passwords')
      warnings.push(...result.warnings)
    } catch (error) {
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
