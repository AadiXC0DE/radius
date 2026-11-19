// Adapted from Ardia SafariDirect (Apache-2.0), Copyright 2026 Mantra Patel.
// Reference 7680d16979b3df05ea568933516e5fe4bfdcd540. Radius changes: opt-in roots,
// isolated profile IDs, bounded reads/snapshots, detailed outcomes, no Keychain access.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { assertSafariPath, readSafariFile } from './safari-import-files'
import { decodeSafariEntities, parseSafariBookmarksPlist, parseSafariSessionPlist } from './safari-import-parsers'
import { safariCheckCancelled, safariWebUrl, type SafariImportData, type SafariImportWarning, type SafariReadOptions, type SafariImportKind, type SafariHistoryEntry } from './safari-import-model'
export type { SafariImportData, SafariImportWarning, SafariSourceProfile, SafariImportedTab } from './safari-import-model'

export type SafariDirectProfileCandidate = {
  sourceId: string
  sourceProfilePath: string
  name: string
  available: { bookmarks: boolean; history: boolean; tabs: boolean }
}

export function discoverSafariDirectProfiles(options: { safariDirectory: string }): { profiles: SafariDirectProfileCandidate[]; warnings: SafariImportWarning[] } {
  const profiles: SafariDirectProfileCandidate[] = []
  const warnings: SafariImportWarning[] = []
  function add(path: string, name: string): void {
    try {
      const sourceProfilePath = assertSafariPath(options.safariDirectory, path)
      if (!lstatSync(sourceProfilePath).isDirectory()) return
      const available = { bookmarks: false, history: false, tabs: false }
      for (const [kind, file] of [['bookmarks', 'Bookmarks.plist'], ['history', 'History.db'], ['tabs', 'LastSession.plist']] as const) {
        try {
          available[kind] = lstatSync(assertSafariPath(sourceProfilePath, join(sourceProfilePath, file))).isFile()
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push({ kind, code: 'unreadable', sourceId: `safari:direct:${sourceProfilePath}`, message: `Safari ${kind} discovery was denied or its path is unsafe.` })
        }
      }
      if (Object.values(available).some(Boolean)) profiles.push({ sourceId: `safari:direct:${sourceProfilePath}`, sourceProfilePath, name, available })
      else warnings.push({ kind: 'tabs', code: 'unsupported', sourceId: `safari:direct:${sourceProfilePath}`, message: 'No supported Safari direct files were found; BrowserState/iCloud-only formats are not supported by this reader.' })
    } catch {
      warnings.push({ kind: 'tabs', code: 'unreadable', message: 'Safari profile discovery could not access a selected directory safely.' })
    }
  }
  add(resolve(options.safariDirectory), 'Default')
  try {
    const directory = assertSafariPath(options.safariDirectory, join(options.safariDirectory, 'Profiles'))
    for (const name of readdirSync(directory)) add(join(directory, name), name)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push({ kind: 'tabs', code: 'unreadable', message: 'Safari profile subdirectories could not be inspected safely.' })
  }
  return { profiles, warnings }
}

/** Minimal non-expanding plist parser. Binary conversion is fed bytes, never a source path. */
export function parseSafariPlist(bytes: Buffer): unknown {
  const xml = bytes.subarray(0, 8).toString() === 'bplist00'
    ? execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: bytes, maxBuffer: 32 * 1024 * 1024, timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe'] }).toString('utf8')
    : bytes.toString('utf8')
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(xml)) throw new Error('Safari plist entity declarations are unsupported.')
  const tokens = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '').match(/<[^>]+>|[^<]+/g)?.filter(t => t.trim()) ?? []
  let position = 0
  function value(depth: number): unknown {
    if (depth > 128) throw new Error('Safari plist exceeds the nesting limit.')
    const token = tokens[position++]
    if (token === '<dict/>') return {}
    if (token === '<array/>') return []
    if (token === '<dict>') {
      const out: Record<string, unknown> = Object.create(null)
      while (tokens[position] !== '</dict>') {
        if (tokens[position++] !== '<key>') throw new Error('Malformed Safari plist dictionary.')
        const key = tokens[position] === '</key>' ? '' : decodeSafariEntities(tokens[position++])
        if (tokens[position++] !== '</key>' || Object.hasOwn(out, key)) throw new Error('Malformed or duplicate Safari plist key.')
        out[key] = value(depth + 1)
      }
      position++
      return out
    }
    if (token === '<array>') {
      const out: unknown[] = []
      while (tokens[position] !== '</array>') out.push(value(depth + 1))
      position++
      return out
    }
    if (token !== undefined && /^<(true|false)\s*\/>$/.test(token)) return token.includes('true')
    const scalar = token?.match(/^<(string|integer|real|date|data)(\s*\/)?\s*>$/)
    if (!scalar) throw new Error('Unsupported or malformed Safari plist value.')
    if (scalar[2]) return ''
    const text = tokens[position] === `</${scalar[1]}>` ? '' : tokens[position++]
    if (text === undefined || tokens[position++] !== `</${scalar[1]}>`) throw new Error('Malformed Safari plist scalar.')
    if (scalar[1] === 'integer' || scalar[1] === 'real') {
      const n = Number(text)
      if (!Number.isFinite(n)) throw new Error('Invalid Safari plist number.')
      return n
    }
    return decodeSafariEntities(text)
  }
  if (!/^<plist\b[^>]*>$/.test(tokens[position++] ?? '')) throw new Error('Not a Safari property list.')
  const result = value(0)
  if (tokens[position++] !== '</plist>' || position !== tokens.length) throw new Error('Malformed Safari property list.')
  return result
}

function readDirectHistory(root: string, report: (message: string) => void): SafariHistoryEntry[] {
  const source = join(root, 'History.db')
  const paths = [source, ...(existsSync(`${source}-wal`) ? [`${source}-wal`] : [])]
  const before = paths.map(path => lstatSync(assertSafariPath(root, path)))
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), 'radius-safari-read-'))
  try {
    for (const path of paths) writeFileSync(join(temporary, basename(path)), readSafariFile(root, path, 128 * 1024 * 1024), { mode: 0o600, flag: 'wx' })
    if (existsSync(`${source}-wal`) !== paths.includes(`${source}-wal`)) throw new Error('Safari history changed while snapshotting.')
    for (let i = 0; i < paths.length; i++) {
      const after = lstatSync(assertSafariPath(root, paths[i]))
      if (after.size !== before[i].size || after.mtimeMs !== before[i].mtimeMs || after.ino !== before[i].ino) throw new Error('Safari history changed while snapshotting.')
    }
    // Preserve visits individually and order by source row identity, not URL or title.
    const sql = 'SELECT i.id AS item_id, v.id AS visit_id, i.url, i.visit_count, v.title, v.visit_time FROM history_items i JOIN history_visits v ON v.history_item = i.id ORDER BY v.id LIMIT 250001'
    const output = execFileSync('/usr/bin/sqlite3', ['-readonly', '-json', join(temporary, 'History.db'), sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe'] })
    const rows = output.trim() ? JSON.parse(output) as Record<string, unknown>[] : []
    if (rows.length > 250000) throw new Error('Safari history exceeds the row limit.')
    return rows.flatMap(row => {
      if (!safariWebUrl(row.url)) { report('A Safari history visit with an unsupported URL was skipped.'); return [] }
      const seconds = Number(row.visit_time)
      if (!Number.isFinite(seconds) || row.visit_time === null) report('A Safari history visit had no valid timestamp; its timestamp was not retained.')
      return [{ url: row.url, title: typeof row.title === 'string' ? row.title : undefined, sourceId: `safari:direct:${root}:history:${row.item_id}:${row.visit_id}`, visitCount: 1, visitTime: Number.isFinite(seconds) && row.visit_time !== null ? Math.floor((seconds + 978307200) * 1000) : undefined }]
    })
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}

export function readSafariDirectProfile(options: SafariReadOptions & { sourceProfilePath: string }): SafariImportData {
  safariCheckCancelled(options.signal)
  const root = assertSafariPath(options.sourceProfilePath, options.sourceProfilePath)
  if (!lstatSync(root).isDirectory()) throw new Error('Safari direct source is not a directory.')
  const sourceId = `safari:direct:${root}`
  const profile = { sourceId, name: basename(root) === 'Safari' ? 'Default' : basename(root), sourcePath: root, bookmarks: [], history: [], tabs: [], extensions: [] } as SafariImportData['profiles'][number]
  const data: SafariImportData = { sourceId, profiles: [profile], bookmarks: [], passwords: [], warnings: [] }
  const report = (kind: SafariImportKind) => (message: string): void => { data.warnings.push({ kind, code: 'invalid-record', sourceId, message }) }
  function read(kind: SafariImportKind, file: string, body: () => void): void {
    if (!options.stores[kind]) return
    safariCheckCancelled(options.signal)
    try { body() } catch (error) {
      data.warnings.push({ kind, code: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable', sourceId, message: `Safari ${kind} could not be read from ${file}; it may be missing, locked, changing, or an unsupported schema. No data was substituted from another profile.` })
    }
  }
  read('bookmarks', 'Bookmarks.plist', () => { profile.bookmarks = parseSafariBookmarksPlist(parseSafariPlist(readSafariFile(root, join(root, 'Bookmarks.plist'))), `${sourceId}:bookmarks`, report('bookmarks')) })
  read('history', 'History.db', () => { profile.history = readDirectHistory(root, report('history')) })
  read('tabs', 'LastSession.plist', () => { profile.tabs = parseSafariSessionPlist(parseSafariPlist(readSafariFile(root, join(root, 'LastSession.plist'))), sourceId, report('tabs')) })
  if (options.stores.tabs && (existsSync(join(root, 'BrowserState.db')) || existsSync(join(root, 'CloudTabs.db')))) data.warnings.push({ kind: 'tabs', code: 'unsupported', sourceId, message: 'Safari BrowserState/iCloud tabs are not read here; only LastSession windows are supported.' })
  const unsupported: Partial<Record<SafariImportKind, string>> = {
    cookies: 'Direct Safari binarycookies are not read by this module: profile/partition ownership cannot be safely inferred. The orchestrator owns separate cookie consent and writing.',
    passwords: 'Direct Safari passwords require an explicit Safari password export; Keychain is never read by this reader.',
    creditCards: 'Direct Safari payment cards are unsupported; no safe Radius card writer is available.',
    extensions: 'Safari extensions cannot be installed as Chromium extensions.',
  }
  for (const [kind, message] of Object.entries(unsupported)) if (options.stores[kind as SafariImportKind]) data.warnings.push({ kind: kind as SafariImportKind, code: 'unsupported', sourceId, message })
  if (options.stores.tabGroups) data.warnings.push({ kind: 'tabs', code: 'unsupported', sourceId, message: 'Direct Safari tab-group reconstruction is not supported here; retain the package session reader for that schema.' })
  for (const kind of ['autofill', 'preferences', 'siteStorage', 'favicons', 'downloadHistory'] as const) if (options.stores[kind]) data.warnings.push({ kind, code: 'unsupported', sourceId, message: `Direct Safari ${kind} is not supported by this reader; no successful import is claimed.` })
  safariCheckCancelled(options.signal)
  return data
}
