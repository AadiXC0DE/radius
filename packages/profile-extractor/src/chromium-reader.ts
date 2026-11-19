// SPDX-License-Identifier: Apache-2.0
// Adapted from Ardia ChromiumBookmarks.swift, ChromiumSessions.swift, ChromiumSecrets.swift,
// Discovery.swift and expo-windows/src/import/chromium.ts (Copyright 2026 Mantra Patel).
// Reference revision: 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius changes: isolated source identities, non-deduplicating bookmark trees,
// bounded reads, partial diagnostics and explicit database inventory (not import).
import { closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type { ProfileExtractorWarning } from './types.js'
import { parseChromiumSession } from './chromium-reader-session.js'
import type { ChromiumBookmarkNode, ChromiumBookmarkReadOptions, ChromiumDataFile, ChromiumReadResult, ChromiumSessionFile, ChromiumSessionReadOptions, ChromiumSessionSnapshot } from './chromium-reader-types.js'

export * from './chromium-reader-types.js'
export { parseChromiumSession } from './chromium-reader-session.js'

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024
const absent = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const warning = (code: string, message: string, path: string, surface: ProfileExtractorWarning['surface']): ProfileExtractorWarning => ({ code, message, path, surface, recoverable: true })

function fileExists(path: string, warnings: ProfileExtractorWarning[], surface: ProfileExtractorWarning['surface']): boolean {
  try {
    const stat = lstatSync(path)
    if (!stat.isFile()) throw new Error('Not a regular source file')
    return true
  } catch (error) {
    if (!absent(error)) warnings.push(warning('chromium-source-unreadable', 'Source is inaccessible or is not a regular file (symlinks are not followed).', path, surface))
    return false
  }
}

/** Bounded read from an explicitly selected file; never consults keys or browser defaults. */
function readBounded(path: string, maxBytes = DEFAULT_MAX_BYTES): Buffer {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid read limit')
  if (!lstatSync(path).isFile()) throw new Error('Not a regular source file')
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Source exceeds the read limit or is not a file')
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.length) {
      const count = readSync(fd, data, offset, data.length - offset, offset)
      if (!count) throw new Error('Source changed during read')
      offset += count
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, offset) !== 0) throw new Error('Source grew during read; retry with a consistent snapshot')
    return data
  } finally { closeSync(fd) }
}

export function discoverChromiumSessionFiles(profilePath: string): ChromiumReadResult<ChromiumSessionFile[]> {
  const warnings: ProfileExtractorWarning[] = [], files: ChromiumSessionFile[] = []
  const restoreOnlyPaths: string[] = []
  for (const directory of ['Sessions', 'Sessions_Encrypted']) {
    const folder = join(profilePath, directory)
    try {
      if (!lstatSync(folder).isDirectory()) throw new Error('Not a regular directory')
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (/^Tabs_\d+$/.test(entry.name)) restoreOnlyPaths.push(join(folder, entry.name))
        if (!entry.name.startsWith('Session_')) continue
        const timestamp = /^Session_(\d+)$/.exec(entry.name)?.[1]
        if (!timestamp || !entry.isFile()) {
          warnings.push(warning('chromium-session-candidate-invalid', 'Unrecognized session filename or non-regular source file.', join(folder, entry.name), 'tabs'))
          continue
        }
        files.push({ path: join(folder, entry.name), kind: 'session', encrypted: directory === 'Sessions_Encrypted', timestamp })
      }
    } catch (error) {
      if (!absent(error)) warnings.push(warning('chromium-session-discovery-failed', 'Cannot list the source session directory.', folder, 'tabs'))
    }
  }
  files.sort((a, b) => {
    const left = BigInt(a.timestamp!), right = BigInt(b.timestamp!)
    return left !== right ? (left > right ? -1 : 1) : Number(a.encrypted) - Number(b.encrypted)
  })
  // Keep legacy candidates even when modern files exist but are unreadable.
  for (const [name, kind] of [['Current Session', 'legacy-current'], ['Last Session', 'legacy-last']] as const) {
    const path = join(profilePath, name)
    if (fileExists(path, warnings, 'tabs')) files.push({ path, kind, encrypted: false })
  }
  // Current/Last Tabs are a different command dialect: never replay as SessionService.
  if (!files.length) {
    for (const name of ['Current Tabs', 'Last Tabs']) {
      const path = join(profilePath, name)
      if (fileExists(path, warnings, 'tabs')) restoreOnlyPaths.push(path)
    }
    for (const path of restoreOnlyPaths) warnings.push(warning('chromium-tab-restore-unsupported', 'Only a TabRestoreService file was found; this reader requires a SessionService file.', path, 'tabs'))
  }
  return { status: warnings.length ? (files.length ? 'partial' : 'error') : files.length ? 'complete' : 'missing', value: files, warnings }
}

export function readChromiumSession(profilePath: string, options: ChromiumSessionReadOptions = {}): ChromiumReadResult<ChromiumSessionSnapshot | null> {
  const discovered = discoverChromiumSessionFiles(profilePath)
  const warnings = [...discovered.warnings]
  let firstFailure: ChromiumReadResult<ChromiumSessionSnapshot | null> | undefined
  for (const file of discovered.value) {
    let result: ChromiumReadResult<ChromiumSessionSnapshot | null>
    try {
      result = parseChromiumSession(readBounded(file.path, options.maxBytes), {
        ...options, sourceIdentity: options.sourceIdentity ?? profilePath, sourcePath: file.path,
      })
    } catch {
      result = { status: 'error', value: null, warnings: [warning('chromium-session-read-failed', 'Could not read a bounded, consistent session file.', file.path, 'tabs')], sourcePath: file.path }
    }
    warnings.push(...result.warnings)
    // A complete empty session is authoritative (all tabs may have been closed).
    // A recoverable partial newer session must not be replaced by an older snapshot.
    if (result.value && (result.status === 'complete' || result.value.tabs.length > 0)) {
      if (firstFailure) warnings.push(warning('chromium-session-older-fallback', 'Using an older source because newer candidates could not be recovered; this is not a complete current snapshot.', file.path, 'tabs'))
      return { ...result, status: warnings.length ? 'partial' : 'complete', warnings }
    }
    firstFailure ??= result
  }
  if (firstFailure) return { ...firstFailure, warnings }
  return { status: discovered.status === 'missing' ? 'missing' : 'error', value: null, warnings }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Keeps local/account roots separate. No display-name matching, URL dedupe or catch-all folder. */
export function parseChromiumBookmarks(value: unknown, options: ChromiumBookmarkReadOptions & { sourcePath?: string; store?: 'profile' | 'account' } = {}): ChromiumReadResult<ChromiumBookmarkNode[]> {
  const warnings: ProfileExtractorWarning[] = [], nodes: ChromiumBookmarkNode[] = []
  const source = options.sourcePath ?? 'Bookmarks'
  const namespace = options.sourceIdentity ?? source
  const warn = (message: string): void => { warnings.push(warning('chromium-bookmarks-schema', message, source, 'bookmarks')) }
  if (!object(value) || !object(value.roots)) {
    warn('Source is not Chromium bookmarks JSON with a roots object.')
    return { status: 'error', value: [], warnings, sourcePath: source }
  }
  if (value.version !== undefined && value.version !== 1) {
    warn(`Unsupported Chromium bookmarks version ${String(value.version)}.`)
    return { status: 'unsupported', value: [], warnings, sourcePath: source }
  }
  if (!Object.keys(value.roots).length) {
    warn('Chromium bookmarks roots object contains no source roots.')
    return { status: 'error', value: [], warnings, sourcePath: source }
  }
  const occurrences = new Map<string, number>()
  const convert = (raw: unknown, position: string, depth = 0): ChromiumBookmarkNode | undefined => {
    if (depth > 128) { warn(`Bookmark subtree at ${position} exceeds the nesting limit.`); return }
    if (!object(raw)) { warn(`Invalid bookmark node at ${position}.`); return }
    const sourceId = typeof raw.guid === 'string' && raw.guid ? `guid:${encodeURIComponent(raw.guid)}`
      : typeof raw.id === 'string' && raw.id ? `id:${encodeURIComponent(raw.id)}` : `position:${position}`
    const occurrence = occurrences.get(sourceId) ?? 0
    occurrences.set(sourceId, occurrence + 1)
    const id = `${namespace}:${options.store ?? 'profile'}:${sourceId}${occurrence ? `:occurrence:${occurrence}` : ''}`
    if (occurrence) warn(`Repeated source bookmark identity at ${position}; retained as a distinct occurrence.`)
    const common = { id, title: typeof raw.name === 'string' ? raw.name : '', source,
      ...(typeof raw.date_added === 'string' ? { dateAdded: raw.date_added } : {}),
      metadata: { sourceBookmarkId: typeof raw.id === 'string' ? raw.id : undefined,
        sourceGuid: typeof raw.guid === 'string' ? raw.guid : undefined, store: options.store ?? 'profile', sourcePosition: position } }
    if (raw.type === 'url' && typeof raw.url === 'string' && raw.url.length) return { ...common, type: 'bookmark', url: raw.url }
    if (raw.type === 'folder') {
      if (!Array.isArray(raw.children)) { warn(`Folder ${position} has no valid children array.`); return { ...common, type: 'folder', children: [] } }
      const children = raw.children.flatMap((child, index) => convert(child, `${position}/${index}`, depth + 1) ?? [])
      return { ...common, type: 'folder', children }
    }
    warn(`Unsupported or malformed bookmark node at ${position}.`)
    return undefined
  }
  const roles = { bookmark_bar: 'toolbar', other: 'other', synced: 'mobile' } as const
  for (const [key, root] of Object.entries(value.roots)) {
    const node = convert(root, key)
    if (!node) continue
    const role = roles[key as keyof typeof roles]
    if (node.type !== 'folder') warn(`Bookmark root ${key} is not a folder; retained without inventing one.`)
    if (!role) warn(`Unrecognized bookmark root ${key}; retained as a custom source root.`)
    nodes.push({ ...node, role: role ?? 'custom' })
  }
  return { status: warnings.length ? (nodes.length ? 'partial' : 'error') : 'complete', value: nodes, warnings, sourcePath: source }
}

export function readChromiumBookmarks(profilePath: string, options: ChromiumBookmarkReadOptions = {}): ChromiumReadResult<ChromiumBookmarkNode[]> {
  const warnings: ProfileExtractorWarning[] = [], nodes: ChromiumBookmarkNode[] = []
  let found = 0, parsed = 0
  for (const [name, store] of [['Bookmarks', 'profile'], ['AccountBookmarks', 'account']] as const) {
    const path = join(profilePath, name)
    if (!fileExists(path, warnings, 'bookmarks')) continue
    found++
    try {
      const result = parseChromiumBookmarks(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readBounded(path, options.maxBytes))), {
        ...options, sourceIdentity: options.sourceIdentity ?? profilePath, sourcePath: path, store,
      })
      warnings.push(...result.warnings)
      nodes.push(...result.value)
      if (result.status === 'complete' || result.status === 'partial') parsed++
    } catch { warnings.push(warning('chromium-bookmarks-read-failed', 'Could not read or parse the source bookmarks file.', path, 'bookmarks')) }
  }
  return { status: warnings.length ? (parsed ? 'partial' : 'error') : found ? 'complete' : 'missing', value: nodes, warnings }
}

/** Discovery only. Does not query/decrypt/copy a database or claim any records were imported. */
export function discoverChromiumDataFiles(profilePath: string): ChromiumReadResult<ChromiumDataFile[]> {
  const warnings: ProfileExtractorWarning[] = [], files: ChromiumDataFile[] = []
  const sources: Array<[string, ChromiumDataFile['kind'], ChromiumDataFile['store']]> = [
    ['History', 'history', 'profile'], ['Archived History', 'history', 'legacy'],
    ['Login Data', 'passwords', 'profile'], ['Login Data For Account', 'passwords', 'account'],
    ['Network/Cookies', 'cookies', 'profile'], ['Cookies', 'cookies', 'legacy'],
    ['Web Data', 'autofill', 'profile'], ['Favicons', 'favicons', 'profile'],
    ['Bookmarks', 'bookmarks', 'profile'], ['AccountBookmarks', 'bookmarks', 'account'],
  ]
  for (const [relative, kind, store] of sources) {
    const path = join(profilePath, ...relative.split('/'))
    if (!fileExists(path, warnings, kind)) continue
    const companionPaths = kind === 'bookmarks' ? [] : ['-wal', '-shm', '-journal']
      .map(suffix => `${path}${suffix}`).filter(companion => fileExists(companion, warnings, kind))
    files.push({ path, kind, store, companionPaths })
  }
  return { status: warnings.length ? (files.length ? 'partial' : 'error') : files.length ? 'complete' : 'missing', value: files, warnings }
}

/** Pure root construction: caller supplies the base directory, this does not inspect the machine. */
export function chromiumChromeChannelRoots(options: { platform: 'darwin' | 'win32' | 'linux'; basePath: string }): Array<{ channel: 'stable' | 'beta' | 'dev' | 'canary'; path: string }> {
  const { platform, basePath } = options
  // basePath is Application Support (macOS), LOCALAPPDATA (Windows), or XDG_CONFIG_HOME (Linux).
  const paths: Array<['stable' | 'beta' | 'dev' | 'canary', string[]]> = platform === 'darwin'
    ? [['stable', ['Google', 'Chrome']], ['beta', ['Google', 'Chrome Beta']], ['dev', ['Google', 'Chrome Dev']], ['canary', ['Google', 'Chrome Canary']]]
    : platform === 'win32'
      ? [['stable', ['Google', 'Chrome', 'User Data']], ['beta', ['Google', 'Chrome Beta', 'User Data']], ['dev', ['Google', 'Chrome Dev', 'User Data']], ['canary', ['Google', 'Chrome SxS', 'User Data']]]
      : [['stable', ['google-chrome']], ['beta', ['google-chrome-beta']], ['dev', ['google-chrome-unstable']]]
  const path = platform === 'win32' ? win32 : posix
  return paths.map(([channel, parts]) => ({ channel, path: path.join(basePath, ...parts) }))
}
