// Adapted from Ardia NetscapeBookmarks, PasswordsCSV, SafariExport and SafariDirect.
// Apache-2.0; Copyright 2026 Mantra Patel. Pinned source 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius: preserve source order/identity; bounded nesting; reject malformed CSV/schema.
import type { ImportedPasswordEntry } from './browser-secret-import'
import { safariArray, safariRecord, safariWebUrl, type SafariBookmarkNode, type SafariHistoryEntry, type SafariImportedTab } from './safari-import-model'

export function decodeSafariEntities(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original, entity: string) => {
    if (!entity.startsWith('#')) return named[entity.toLowerCase()] ?? original
    const n = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : original
  })
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) result[match[1].toLowerCase()] = decodeSafariEntities(match[2] ?? match[3] ?? match[4])
  return result
}
function positive(value: unknown): number | undefined { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : undefined }
export function parseBookmarksHtml(html: string, sourceId = 'safari:bookmarks', report: (message: string) => void = () => {}): SafariBookmarkNode[] {
  const root: SafariBookmarkNode[] = []
  const stack: SafariBookmarkNode[][] = [root]
  let pending: Extract<SafariBookmarkNode, { type: 'folder' }> | undefined
  let ordinal = 0
  let capture: { name: 'h3' | 'a'; attrs: Record<string, string>; text: string } | undefined
  function finish(unterminated: boolean): void {
    if (!capture) return
    const { name, attrs, text } = capture
    capture = undefined
    if (unterminated) report('Safari bookmark markup contained an unclosed title; the available text was retained.')
    const dateAdded = positive(attrs.add_date)
    const common = { sourceId: `${sourceId}:${ordinal++}`, dateAdded: dateAdded === undefined ? undefined : dateAdded * 1000 }
    pending = undefined
    if (name === 'h3') {
      const role = attrs.personal_toolbar_folder?.toLowerCase() === 'true' || attrs.id === 'com.apple.FavoritesBar' ? 'toolbar' : attrs.id === 'com.apple.ReadingList' ? 'readingList' : attrs.unfiled_bookmarks_folder?.toLowerCase() === 'true' ? 'other' : undefined
      pending = { type: 'folder', title: decodeSafariEntities(text).trim(), children: [], ...common, role }
      stack[stack.length - 1].push(pending)
    } else if (safariWebUrl(attrs.href)) stack[stack.length - 1].push({ type: 'bookmark', title: decodeSafariEntities(text).trim() || attrs.href, url: attrs.href, ...common })
    else report('A Safari bookmark with a missing or unsupported URL was skipped.')
  }
  // Linear scanner: avoid repeated regex rescans on malicious, unterminated anchors.
  // Physical newlines and quoted '>' attributes do not affect nesting.
  let cursor = 0
  while (cursor < html.length) {
    const start = html.indexOf('<', cursor)
    if (start < 0) { if (capture) capture.text += html.slice(cursor); break }
    if (capture) capture.text += html.slice(cursor, start)
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4)
      if (end < 0) { report('Safari bookmark markup contained an unclosed comment.'); break }
      cursor = end + 3
      continue
    }
    let end = start + 1
    let quote = ''
    for (; end < html.length; end++) {
      const character = html[end]
      if (quote) { if (character === quote) quote = '' }
      else if (character === '"' || character === "'") quote = character
      else if (character === '>') break
    }
    if (end === html.length) { report('Safari bookmark markup contained an unclosed tag.'); break }
    cursor = end + 1
    const tag = html.slice(start, cursor)
    const match = tag.match(/^<\s*(\/?)\s*([a-z0-9]+)/i)
    if (!match) continue
    const name = match[2].toLowerCase()
    const closing = match[1] === '/'
    if (capture) {
      if (closing && name === capture.name) { finish(false); continue }
      if (['dt', 'dl', 'h3', 'a'].includes(name)) finish(true)
      else continue
    }
    if (!closing && (name === 'h3' || name === 'a')) capture = { name, attrs: attributes(tag), text: '' }
    else if (closing && name === 'dl') {
      if (stack.length > 1) stack.pop()
      pending = undefined
    } else if (!closing && name === 'dl' && pending) {
      if (stack.length >= 128) throw new Error('Safari bookmarks exceed the nesting limit.')
      stack.push(pending.children)
      pending = undefined
    }
  }
  finish(true)
  return root
}

export function parseHistoryJson(json: string, sourceId = 'safari:history', report: (message: string) => void = () => {}): SafariHistoryEntry[] {
  const top = safariRecord(JSON.parse(json))
  if (!Array.isArray(top.history)) throw new Error('Safari history JSON has no history array.')
  return top.history.flatMap((value, i) => {
    const row = safariRecord(value)
    if (!safariWebUrl(row.url) || row.destination_url !== undefined) { report('A Safari history row with an unsupported URL or redirect-only record was skipped.'); return [] }
    const micros = positive(row.time_usec)
    if (row.time_usec !== undefined && micros === undefined) report('A Safari history timestamp was invalid and was not retained.')
    return [{ url: row.url, title: typeof row.title === 'string' ? row.title : undefined, sourceId: `${sourceId}:${i}`, visitTime: micros === undefined ? undefined : Math.floor(micros / 1000), visitCount: Math.max(1, Math.floor(positive(row.visit_count ?? row.visits_count) ?? 1)) }]
  })
}

export function parseSafariCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let closed = false
  function endField(): void { row.push(field); field = ''; closed = false }
  function endRow(): void { endField(); if (row.some(v => v !== '')) rows.push(row); row = [] }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else { quoted = false; closed = true }
      } else field += c
    } else if (c === ',') endField()
    else if (c === '\n' || c === '\r') { endRow(); if (c === '\r' && text[i + 1] === '\n') i++ }
    else if (c === '"' && field === '' && !closed) quoted = true
    else { if (closed || c === '"') throw new Error('Malformed Safari password CSV.'); field += c }
  }
  if (quoted) throw new Error('Unterminated quoted Safari password CSV field.')
  if (field || row.length || closed) endRow()
  return rows
}

export function parsePasswordsCsv(csv: string, report: (message: string) => void = () => {}): ImportedPasswordEntry[] {
  const [header, ...rows] = parseSafariCsv(csv)
  if (!header) throw new Error('Safari password CSV is empty.')
  const keys = header.map(value => value.trim().toLowerCase())
  function column(names: string[]): number { return names.map(name => keys.indexOf(name)).find(i => i >= 0) ?? -1 }
  const url = column(['url', 'login_uri', 'website', 'web site', 'origin', 'hostname', 'login url'])
  const password = column(['password', 'login_password', 'pass'])
  const username = column(['username', 'login_username', 'login', 'user', 'email', 'user name'])
  if (url < 0 || password < 0) throw new Error('Safari password CSV needs URL and password columns.')
  return rows.flatMap(row => {
    if (row.length !== header.length) throw new Error('Safari password CSV has an inconsistent column count.')
    const origin = row[url].trim()
    if (!safariWebUrl(origin) || row[password] === '') { report('A Safari password row with an unsupported URL or empty password was skipped.'); return [] }
    return [{ origin, username: username < 0 ? '' : row[username], password: row[password] }]
  })
}

export function parseSafariBookmarksPlist(value: unknown, sourceId: string, report: (message: string) => void = () => {}): SafariBookmarkNode[] {
  const root = safariRecord(value)
  if (!Array.isArray(root.Children)) throw new Error('Safari bookmarks plist has no Children array.')
  function node(value: unknown, id: string, depth: number): SafariBookmarkNode[] {
    if (depth > 128) throw new Error('Safari bookmarks exceed the nesting limit.')
    const row = safariRecord(value)
    // Include position even with a UUID: malformed duplicate source UUIDs remain distinct.
    const sourceId = typeof row.WebBookmarkUUID === 'string' ? `${id}:${row.WebBookmarkUUID}` : id
    if (row.WebBookmarkType === 'WebBookmarkTypeLeaf' && safariWebUrl(row.URLString)) {
      const added = safariRecord(row.ReadingList).DateAdded
      const dateAdded = typeof added === 'string' && Number.isFinite(Date.parse(added)) ? Date.parse(added) : undefined
      return [{ type: 'bookmark', url: row.URLString, title: String(safariRecord(row.URIDictionary).title ?? row.URLString), sourceId, dateAdded }]
    }
    if (row.WebBookmarkType !== 'WebBookmarkTypeList') { report('An unsupported Safari bookmark type or URL was skipped.'); return [] }
    if (!Array.isArray(row.Children)) throw new Error('Safari bookmark folder has no Children array.')
    const roles: Record<string, 'toolbar' | 'menu' | 'readingList'> = { BookmarksBar: 'toolbar', BookmarksMenu: 'menu', 'com.apple.ReadingList': 'readingList' }
    const role = roles[String(row.WebBookmarkIdentifier ?? row.Title)]
    return [{ type: 'folder', title: typeof row.Title === 'string' ? row.Title : '', role, sourceId, children: safariArray(row.Children).flatMap((child, i) => node(child, `${id}:${i}`, depth + 1)) }]
  }
  return root.Children.flatMap((child, i) => node(child, `${sourceId}:${i}`, 0))
}

export function parseSafariSessionPlist(value: unknown, sourceId: string, report: (message: string) => void = () => {}): SafariImportedTab[] {
  const root = safariRecord(value)
  if (!Array.isArray(root.SessionWindows)) throw new Error('Safari session plist has no SessionWindows array.')
  return root.SessionWindows.flatMap((value, windowIndex) => {
    const window = safariRecord(value)
    if (!Array.isArray(window.TabStates)) throw new Error('Safari session window has no TabStates array.')
    return window.TabStates.flatMap((value, sourceIndex) => {
      const tab = safariRecord(value)
      if (!safariWebUrl(tab.TabURL)) { report('A Safari session tab with a missing or unsupported URL was skipped.'); return [] }
      if (tab.TabGroupUUID !== undefined || tab.TabGroupIdentifier !== undefined || window.TabGroups !== undefined) report('Safari LastSession tab-group metadata is not supported by this reader; use the package native-session adapter where available.')
      return [{ sourceId: `${sourceId}:window:${windowIndex}:tab:${sourceIndex}`, url: tab.TabURL, title: String(tab.TITLE ?? tab.TabTitle ?? ''), windowIndex, sourceIndex, active: sourceIndex === (window.SelectedTabIndex ?? 0), pinned: tab.IsPinned === true || tab.TabIsPinned === true }]
    })
  })
}
