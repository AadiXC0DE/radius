import type {
  ImportedBookmarkNode,
  ImportedHistoryEntry,
  ImportedPassword,
} from 'electron'

export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"'
        i++
      } else if (c === '"') quoted = false
      else value += c
    } else if (c === '"' && !value) quoted = true
    else if (c === ',') {
      row.push(value)
      value = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(value)
      if (row.some(Boolean)) rows.push(row)
      row = []
      value = ''
    } else value += c
  }
  if (quoted) throw new Error('The CSV has an unfinished quoted field.')
  row.push(value)
  if (row.some(Boolean)) rows.push(row)
  return rows
}
function webURL(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}
export type ParsedPasswordFile = {
  entries: ImportedPassword[]
  skipped: number
  warnings: string[]
}

export function parsePasswordFileWithWarnings(text: string): ParsedPasswordFile {
  const [header, ...rows] = parseCSV(text)
  const index = new Map(
    (header ?? []).map((v, i) => [v.trim().toLowerCase(), i]),
  )
  const url = index.get('url') ?? index.get('origin') ?? index.get('website')
  const password = index.get('password')
  const username = index.get('username') ?? index.get('user')
  if (url === undefined || password === undefined)
    throw new Error('Choose a password CSV with URL and password columns.')
  const entries = rows
    .map((row) => ({
      origin: (row[url] ?? '').trim(),
      username: username === undefined ? '' : (row[username] ?? ''),
      password: row[password] ?? '',
    }))
    .filter((p) => webURL(p.origin) && p.password.length > 0)
  // Real browser exports (especially Safari's Passwords.csv) legitimately
  // include passkey-only rows (blank password) and app/Wi-Fi entries (blank or
  // non-http URL). Import all valid web passwords and warn about skipped rows
  // so partial exports are not offered for cleanup; only fail if none exist.
  if (rows.length > 0 && entries.length === 0)
    throw new Error(
      'Some password rows have an invalid URL or no password. Fix the export and try again.',
    )
  const skipped = rows.length - entries.length
  const warnings = skipped > 0
    ? [
        `${skipped} ${skipped === 1 ? 'password row had' : 'password rows had'} no web URL or password and ${skipped === 1 ? 'was' : 'were'} skipped.`,
      ]
    : []
  return { entries, skipped, warnings }
}

export function parsePasswordFile(text: string): ImportedPassword[] {
  return parsePasswordFileWithWarnings(text).entries
}
const entities = (s: string): string =>
  s.replace(
    /&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi,
    (_, code, name) => {
      if (code) {
        const point = parseInt(
          code.replace(/^x/i, ''),
          /^x/i.test(code) ? 16 : 10,
        )
        return point <= 0x10ffff ? String.fromCodePoint(point) : ''
      }
      return (
        { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[
          name.toLowerCase()
        ] ?? ''
      )
    },
  )
const label = (s: string): string => entities(s.replace(/<[^>]*>/g, '')).trim()
export function parseBookmarkFile(text: string): ImportedBookmarkNode[] {
  if (!/<(?:DL|A)\b/i.test(text))
    throw new Error('Choose a bookmarks HTML export.')
  const root: ImportedBookmarkNode[] = []
  const stack = [root]
  let pending: ImportedBookmarkNode[] | undefined
  for (const match of text.matchAll(
    /<H3\b[^>]*>([\s\S]*?)<\/H3>|<A\b([^>]*)>([\s\S]*?)<\/A>|<\/?DL\b[^>]*>/gi,
  )) {
    if (match[1] !== undefined) {
      const children: ImportedBookmarkNode[] = []
      stack.at(-1)?.push({ title: label(match[1]) || 'Folder', children })
      pending = children
    } else if (match[2] !== undefined) {
      const href = match[2].match(
        /\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
      )
      const url = entities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '')
      if (webURL(url))
        stack.at(-1)?.push({ title: label(match[3]) || url, url })
    } else if (/^<\/DL/i.test(match[0])) {
      if (stack.length > 1) stack.pop()
      pending = undefined
    } else if (pending) {
      stack.push(pending)
      pending = undefined
    }
  }
  return root
}
export function parseHistoryFile(
  text: string,
  format: 'json' | 'csv',
): ImportedHistoryEntry[] {
  let rows: Array<Record<string, unknown>>
  if (format === 'json') {
    const parsed = JSON.parse(text)
    rows = Array.isArray(parsed)
      ? parsed
      : (parsed['Browser History'] ?? parsed.history ?? parsed.entries)
    if (!Array.isArray(rows))
      throw new Error('Choose Safari History.json or a history CSV.')
  } else {
    const [header, ...records] = parseCSV(text)
    const keys = (header ?? []).map((v) => v.trim().toLowerCase())
    if (!keys.some((k) => ['url', 'address'].includes(k)))
      throw new Error('The history CSV needs a URL column.')
    rows = records.map((values) =>
      Object.fromEntries(keys.map((key, i) => [key, values[i]])),
    )
  }
  return rows.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const url = row.url ?? row.address
    if (!webURL(url)) return []
    const raw =
      row.visitTime ?? row.visit_time ?? row.time ?? row.last_visit_time
    let time =
      row.time_usec !== undefined
        ? Number(row.time_usec) / 1000
        : typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim()
            ? Number(raw) || Date.parse(raw)
            : undefined
    if (time !== undefined && time > 0 && time < 1e11) time *= 1000
    return [
      {
        url,
        ...(typeof row.title === 'string' ? { title: row.title } : {}),
        ...(Number.isFinite(time) && typeof time === 'number' && time > 0
          ? { visitTime: time }
          : {}),
      },
    ]
  })
}
export function bookmarksHTML(nodes: ImportedBookmarkNode[]): string {
  const escape = (value: string) =>
    value.replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c] ?? c,
    )
  const render = (list: ImportedBookmarkNode[]): string =>
    list
      .map((n) =>
        Array.isArray(n.children)
          ? `<DT><H3>${escape(n.title ?? '')}</H3>\n<DL><p>\n${render(n.children ?? [])}</DL><p>\n`
          : `<DT><A HREF="${escape(n.url ?? '')}">${escape(n.title ?? n.url ?? '')}</A>\n`,
      )
      .join('')
  return (
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<DL><p>\n' +
    render(nodes) +
    '</DL><p>\n'
  )
}

/** Chromium JSON bookmark trees are shared by browser import and HTML export. */
export function parseChromiumBookmarks(text: string): ImportedBookmarkNode[] {
  const file = JSON.parse(text)
  const convert = (node: unknown): ImportedBookmarkNode[] => {
    if (!node || typeof node !== 'object') return []
    const value = node as Record<string, unknown>
    const title = String(value.name ?? '')
    if (Array.isArray(value.children))
      return [{ title, children: value.children.flatMap(convert) }]
    return webURL(value.url) ? [{ title, url: value.url }] : []
  }
  return Object.values(file.roots ?? {}).flatMap(convert)
}

/**
 * Combine the bookmark stores of one Chromium profile. Chrome keeps bookmarks
 * saved to the signed-in account in `AccountBookmarks`, next to the profile's
 * local `Bookmarks`, and both files have the same root folders (Bookmarks bar,
 * Other bookmarks, ...). Roots with the same title are merged into one folder
 * so the destination gets each root once, with the links of every store.
 */
export function mergeChromiumBookmarkStores(
  stores: ReadonlyArray<ReadonlyArray<ImportedBookmarkNode>>,
): ImportedBookmarkNode[] {
  const merged: ImportedBookmarkNode[] = []
  const folders = new Map<string, ImportedBookmarkNode & { children: ImportedBookmarkNode[] }>()
  for (const root of stores.flat()) {
    if (!root.children) {
      merged.push(root)
      continue
    }
    const existing = folders.get(root.title)
    if (existing) {
      existing.children.push(...root.children)
      continue
    }
    const folder = { ...root, children: [...root.children] }
    folders.set(root.title, folder)
    merged.push(folder)
  }
  return merged
}
