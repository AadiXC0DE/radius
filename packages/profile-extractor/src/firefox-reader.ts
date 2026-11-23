// SPDX-License-Identifier: Apache-2.0
// Format behavior adapted from Ardia Core/Firefox.swift and Windows firefox.ts,
// Copyright 2026 Mantra Patel, commit 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius changes: explicit consent, source identities, scope isolation, bounded
// parsing, navigation/window metadata, and partial-result reporting. No GPL
// engine/Helium code is used. See firefox-reader-INTEGRATION.md.
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import type { ExtractedBookmarkNode, ExtractedCookie, ExtractedHistoryEntry, ExtractedTab, ExtractedTabGroup } from './types.js'
import { decodeFirefoxMozLz4, FIREFOX_MAX_SESSION_BYTES } from './firefox-reader-lz4.js'
import { readFirefoxSqliteSnapshot, type FirefoxSqliteQuery, type FirefoxSqliteReader, type FirefoxSqliteRow } from './firefox-reader-sqlite.js'

export { decodeFirefoxMozLz4 } from './firefox-reader-lz4.js'
export { readFirefoxSqliteSnapshot } from './firefox-reader-sqlite.js'
export type { FirefoxSqliteReader, FirefoxSqliteQuery, FirefoxSqliteRow } from './firefox-reader-sqlite.js'

export type FirefoxSurface = 'profiles' | 'tabs' | 'bookmarks' | 'history' | 'cookies' | 'passwords'
export type FirefoxWarning = {
  code: string
  message: string
  surface: FirefoxSurface
  path?: string
  sourceId?: string
}
export type FirefoxReadResult<T> = {
  data: T
  status: 'ok' | 'partial' | 'unavailable' | 'not-requested'
  warnings: FirefoxWarning[]
  skippedCount: number
}
export type FirefoxProfile = {
  id: string
  name: string
  path: string
  sourcePath: string
  section: string
  isRelative: boolean
  isDefault: boolean
  sourceOrder: number
}
export type FirefoxScope = {
  originAttributes: Record<string, unknown>
  rawOriginAttributes: unknown
  userContextId: number
  privateBrowsingId: number
  /** A partition key is retained as Firefox metadata, NOT guessed as Chromium CHIPS. */
  partitionKey?: string
  requiresIsolatedDestination: boolean
  reasons: string[]
}
export type FirefoxContainer = {
  userContextId: number
  name?: string
  icon?: string
  color?: string
  public?: boolean
  metadata: Record<string, unknown>
}
export type FirefoxTab = ExtractedTab & {
  sourceId: string
  windowId: string
  scope: FirefoxScope
  requiresIsolatedDestination: boolean
}
export type FirefoxWindow = {
  id: string
  sourceOrder: number
  selectedSourceTabIndex: number | null
  tabIndexes: number[]
  isPrivate: boolean
}
export type FirefoxSession = {
  version: 1
  tabs: FirefoxTab[]
  groups: ExtractedTabGroup[]
  windows: FirefoxWindow[]
  activeTabIndex: number | null
  containers: FirefoxContainer[]
  sourceFile?: string
}
export type FirefoxCookie = Omit<ExtractedCookie, 'sameSite' | 'partitionKey'> & {
  sourceId: string
  scope: FirefoxScope
  requiresIsolatedDestination: boolean
  /** Already normalized; Firefox's integer enum is NOT Chromium's enum. */
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  metadata: Record<string, unknown>
}
export type FirefoxBookmark = {
  sourceId: string
  id?: string
  guid?: string
  type: 'folder' | 'bookmark' | 'separator'
  title: string
  url?: string
  children?: FirefoxBookmark[]
  dateAdded?: string
  role?: string
  metadata: Record<string, unknown>
}
export type FirefoxHistoryEntry = ExtractedHistoryEntry & { sourceId: string; metadata: Record<string, unknown> }
export type FirefoxReaderOptions = { sqliteReader?: FirefoxSqliteReader }

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const text = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined
const number = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined
const integer = (value: unknown): number | undefined => Number.isSafeInteger(value) ? value as number : undefined
const id = (value: unknown): string | undefined => text(value) ?? (integer(value) === undefined ? undefined : String(value))
const warning = (surface: FirefoxSurface, code: string, message: string, sourceId?: string): FirefoxWarning => ({ surface, code, message, ...(sourceId ? { sourceId } : {}) })
const result = <T>(data: T, warnings: FirefoxWarning[] = [], skippedCount = 0): FirefoxReadResult<T> => ({ data, warnings, skippedCount, status: warnings.length ? 'partial' : 'ok' })
const unavailable = <T>(data: T, surface: FirefoxSurface, path: string): FirefoxReadResult<T> => ({
  data, status: 'unavailable', skippedCount: 0,
  warnings: [{ surface, path, code: 'firefox_source_unreadable', message: `Firefox ${surface} source is missing, malformed, changing, inaccessible, or exceeds the read limit. Close Firefox and retry.` }],
})
const notRequested = <T>(data: T): FirefoxReadResult<T> => ({ data, status: 'not-requested', warnings: [], skippedCount: 0 })
const emptySession = (): FirefoxSession => ({ version: 1, tabs: [], groups: [], windows: [], activeTabIndex: null, containers: [] })

function readBounded(path: string, maxBytes: number): Buffer {
  const fd = openSync(path, 'r')
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.size > maxBytes) throw new Error('Source exceeds limit')
    const data = Buffer.alloc(info.size + 1)
    let size = 0
    while (size < data.length) {
      const read = readSync(fd, data, size, data.length - size, null)
      if (!read) break
      size += read
    }
    if (size !== info.size || fstatSync(fd).mtimeMs !== info.mtimeMs) throw new Error('Source changed during read')
    return data.subarray(0, size)
  } finally { closeSync(fd) }
}

/** Pure INI parser: keeps section/source order, even duplicate names or paths. */
export function parseFirefoxProfilesIni(ini: string, root: string): FirefoxReadResult<FirefoxProfile[]> {
  const warnings: FirefoxWarning[] = []
  const sections: Array<{ name: string; values: Map<string, string>; order: number; invalid: boolean }> = []
  let current: typeof sections[number] | undefined
  for (const [lineIndex, raw] of ini.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || /^[;#]/.test(line)) continue
    const section = /^\[([^\]]+)\]$/.exec(line)
    if (section) {
      current = { name: section[1]!, values: new Map(), order: sections.length, invalid: false }
      sections.push(current)
      continue
    }
    const equals = line.indexOf('=')
    if (!current || equals <= 0 || line.startsWith('[')) {
      warnings.push(warning('profiles', 'firefox_ini_malformed', `Malformed profiles.ini line ${lineIndex + 1}.`))
      if (line.startsWith('[')) current = undefined
      continue
    }
    const key = line.slice(0, equals).trim()
    if (current.values.has(key)) {
      current.invalid = true
      warnings.push(warning('profiles', 'firefox_ini_duplicate_key', `Ambiguous key in section ${current.name}; section is skipped.`))
    }
    current.values.set(key, line.slice(equals + 1).trim())
  }
  const windows = /^[A-Za-z]:[\\/]/.test(root) || root.startsWith('\\\\')
  const paths = windows ? win32 : { isAbsolute, resolve, relative, sep }
  const installDefaults = new Set(sections.filter(s => !s.invalid && s.name.startsWith('Install')).flatMap(s => {
    const value = s.values.get('Default')
    return value ? [paths.resolve(root, value)] : []
  }))
  const profiles: FirefoxProfile[] = []
  let skipped = 0
  for (const section of sections.filter(s => /^Profile\d+$/.test(s.name))) {
    const sourcePath = section.values.get('Path') ?? ''
    const relativeValue = section.values.get('IsRelative') ?? '1'
    const isRelative = relativeValue === '1'
    const path = paths.resolve(root, sourcePath)
    const escaped = paths.relative(paths.resolve(root), path)
    if (section.invalid || !sourcePath || sourcePath.includes('\0') || !['0', '1'].includes(relativeValue) ||
        (isRelative && (paths.isAbsolute(sourcePath) || escaped === '..' || escaped.startsWith(`..${paths.sep}`))) ||
        (!isRelative && !paths.isAbsolute(sourcePath))) {
      skipped++
      warnings.push(warning('profiles', 'firefox_profile_path_invalid', `Invalid or ambiguous path in ${section.name}; profile skipped.`))
      continue
    }
    profiles.push({ id: `firefox:${paths.resolve(root)}:${section.name}:${section.order}`, name: section.values.get('Name') || sourcePath,
      path, sourcePath, section: section.name, sourceOrder: section.order, isRelative,
      isDefault: installDefaults.size ? installDefaults.has(path) : section.values.get('Default') === '1' })
  }
  if (!profiles.length) warnings.push(warning('profiles', 'firefox_profiles_missing', 'profiles.ini contains no usable Firefox profile sections.'))
  return result(profiles, warnings, skipped)
}

/** Explicit caller-supplied Firefox root only; never scans the real home directory. */
export function discoverFirefoxProfiles(root: string): FirefoxReadResult<FirefoxProfile[]> {
  const path = join(root, 'profiles.ini')
  try { return parseFirefoxProfilesIni(readBounded(path, 1024 * 1024).toString('utf8'), root) }
  catch { return unavailable([], 'profiles', path) }
}

/** Unknown/malformed attributes fail CLOSED, never become a default scope. */
export function parseFirefoxOriginAttributes(raw: unknown, supplemental: Record<string, unknown> = {}): FirefoxScope {
  const attributes: Record<string, unknown> = Object.create(null)
  const reasons: string[] = []
  if (typeof raw === 'string') {
    for (const pair of raw.replace(/^\^/, '').split('&').filter(Boolean)) {
      const equals = pair.indexOf('=')
      if (equals <= 0) { reasons.push('malformed-origin-attributes'); continue }
      try {
        const key = decodeURIComponent(pair.slice(0, equals))
        const value = decodeURIComponent(pair.slice(equals + 1))
        if (Object.hasOwn(attributes, key)) reasons.push('duplicate-origin-attribute')
        attributes[key] = value
      } catch { reasons.push('malformed-origin-attributes') }
    }
  } else if (object(raw)) {
    Object.assign(attributes, raw)
  } else if (raw !== undefined) reasons.push('malformed-origin-attributes')
  for (const [key, value] of Object.entries(supplemental)) {
    if (value === undefined) continue
    if (Object.hasOwn(attributes, key) && String(attributes[key]) !== String(value)) reasons.push('conflicting-origin-attribute')
    attributes[key] = value
  }
  const numeric = (key: string): number => {
    const value = attributes[key]
    if (value === undefined) return 0
    if ((typeof value === 'number' || typeof value === 'string') && /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value))) return Number(value)
    reasons.push(`invalid-${key}`)
    return 0
  }
  const userContextId = numeric('userContextId')
  const privateBrowsingId = numeric('privateBrowsingId')
  if (userContextId !== 0) reasons.push('container')
  if (privateBrowsingId !== 0) reasons.push('private-browsing')
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'userContextId' || key === 'privateBrowsingId') continue
    if (['firstPartyDomain', 'partitionKey', 'geckoViewSessionContextId'].includes(key)) {
      if (value !== '' && value !== undefined) reasons.push(key)
    } else reasons.push(`unknown-origin-attribute:${key}`)
  }
  return { rawOriginAttributes: raw, originAttributes: attributes, userContextId, privateBrowsingId,
    partitionKey: text(attributes.partitionKey), requiresIsolatedDestination: reasons.length > 0, reasons }
}

export function parseFirefoxContainers(json: unknown): FirefoxReadResult<FirefoxContainer[]> {
  const top = object(json)
  if (!top || !Array.isArray(top.identities)) return unavailable([], 'tabs', 'containers.json')
  const warnings: FirefoxWarning[] = []
  const containers: FirefoxContainer[] = []
  const seen = new Set<number>()
  let skipped = 0
  for (const value of top.identities) {
    const row = object(value)
    const context = integer(row?.userContextId)
    if (!row || context === undefined || context <= 0 || seen.has(context)) {
      skipped++
      warnings.push(warning('tabs', 'firefox_container_invalid', 'Malformed or duplicate container identity was skipped.'))
      continue
    }
    seen.add(context)
    containers.push({ userContextId: context, name: text(row.name), icon: text(row.icon), color: text(row.color),
      public: typeof row.public === 'boolean' ? row.public : undefined, metadata: { ...row } })
  }
  return result(containers, warnings, skipped)
}

export function parseFirefoxSession(json: unknown, sourceIdentity = 'firefox-session', containers: FirefoxContainer[] = []): FirefoxReadResult<FirefoxSession> {
  const top = object(json)
  if (!top || !Array.isArray(top.windows)) throw new Error('Firefox session store has no windows array')
  const data = emptySession()
  data.containers = containers
  const warnings: FirefoxWarning[] = []
  let skipped = 0
  if (top.version !== undefined && (!Array.isArray(top.version) || top.version[0] !== 'sessionrestore' || top.version[1] !== 1)) {
    warnings.push(warning('tabs', 'firefox_session_version_unknown', 'Unknown Firefox session schema version; recognized fields are read on a best-effort basis.'))
  }
  const selectedWindow = integer(top.selectedWindow) ?? 1
  if (top.selectedWindow !== undefined && (integer(top.selectedWindow) === undefined || selectedWindow < 1 || selectedWindow > top.windows.length)) {
    warnings.push(warning('tabs', 'firefox_selected_window_invalid', 'Invalid selected-window index was not restored.'))
  }
  for (const [w, value] of top.windows.entries()) {
    const window = object(value)
    const windowId = `${sourceIdentity}:window:${w}`
    if (!window || !Array.isArray(window.tabs)) {
      warnings.push(warning('tabs', 'firefox_window_invalid', 'Malformed session window was skipped.', windowId))
      skipped++
      continue
    }
    const selected = integer(window.selected) ?? 1
    const selectedIndex = selected > 0 && selected <= window.tabs.length ? selected - 1 : null
    if (selectedIndex === null && window.tabs.length) warnings.push(warning('tabs', 'firefox_selected_tab_invalid', 'Invalid selected-tab index was not restored.', windowId))
    const windowRecord: FirefoxWindow = { id: windowId, sourceOrder: w, selectedSourceTabIndex: selectedIndex, tabIndexes: [], isPrivate: window.isPrivate === true }
    data.windows.push(windowRecord)
    const groupIds = new Map<string, string>()
    const ambiguousGroupIds = new Set<string>()
    if (window.groups !== undefined && !Array.isArray(window.groups)) warnings.push(warning('tabs', 'firefox_groups_invalid', 'Malformed source groups were not restored.', windowId))
    for (const [g, value] of (Array.isArray(window.groups) ? window.groups : []).entries()) {
      const group = object(value)
      const sourceGroupId = id(group?.id)
      if (!group || sourceGroupId === undefined || groupIds.has(sourceGroupId) || ambiguousGroupIds.has(sourceGroupId)) {
        if (sourceGroupId !== undefined) {
          const previousId = groupIds.get(sourceGroupId)
          if (previousId) data.groups = data.groups.filter(item => item.id !== previousId)
          groupIds.delete(sourceGroupId)
          ambiguousGroupIds.add(sourceGroupId)
        }
        warnings.push(warning('tabs', 'firefox_group_invalid', 'Malformed or ambiguous source group was skipped.', windowId))
        continue
      }
      const groupId = `${windowId}:group:${sourceGroupId}`
      groupIds.set(sourceGroupId, groupId)
      data.groups.push({ id: groupId, name: text(group.name) ?? '', collapsed: group.collapsed === true,
        createdAt: number(group.createdAt) ?? 0, color: text(group.color), tabIndexes: [],
        metadata: { firefox: { ...group, sourceOrder: g, windowId } } })
    }
    for (const [position, value] of window.tabs.entries()) {
      const sourceId = `${windowId}:tab:${position}`
      const tab = object(value)
      if (!tab || !Array.isArray(tab.entries) || !tab.entries.length) {
        skipped++
        warnings.push(warning('tabs', 'firefox_tab_invalid', 'Tab without navigation entries was skipped.', sourceId))
        continue
      }
      const oneBased = integer(tab.index) ?? tab.entries.length
      const activeIndex = Math.min(Math.max(oneBased, 1), tab.entries.length) - 1
      if (oneBased < 1 || oneBased > tab.entries.length || (tab.index !== undefined && integer(tab.index) === undefined)) {
        warnings.push(warning('tabs', 'firefox_navigation_index_invalid', 'Invalid navigation index was clamped to a source entry.', sourceId))
      }
      const activeEntry = object(tab.entries[activeIndex])
      if (!text(activeEntry?.url)) {
        skipped++
        warnings.push(warning('tabs', 'firefox_active_entry_invalid', 'Tab with malformed active navigation entry was skipped.', sourceId))
        continue
      }
      const history: Array<{ url: string; title?: string }> = []
      let mappedActive = 0
      for (const [entryIndex, value] of tab.entries.entries()) {
        const entry = object(value)
        if (!text(entry?.url)) {
          warnings.push(warning('tabs', 'firefox_navigation_entry_invalid', 'Malformed navigation entry was skipped.', sourceId))
          continue
        }
        if (entryIndex === activeIndex) mappedActive = history.length
        history.push({ url: entry!.url as string, title: text(entry!.title) })
        if (entry!.children || entry!.postdata_b64 || entry!.structuredCloneState) warnings.push(warning('tabs', 'firefox_navigation_state_unsupported', 'Frame, POST, or structured navigation state is not replayed.', sourceId))
      }
      const scope = parseFirefoxOriginAttributes(tab.originAttributes, {
        userContextId: tab.userContextId,
        privateBrowsingId: window.isPrivate === true || tab.isPrivate === true ? 1
          : (window.isPrivate !== undefined && typeof window.isPrivate !== 'boolean') || (tab.isPrivate !== undefined && typeof tab.isPrivate !== 'boolean')
            ? 'invalid-private-state' : tab.privateBrowsingId,
      })
      if (scope.requiresIsolatedDestination) warnings.push(warning('tabs', 'firefox_tab_scope_requires_destination', 'Tab requires a matching isolated destination; do not restore in the default account.', sourceId))
      if (scope.userContextId > 0 && !containers.some(c => c.userContextId === scope.userContextId)) warnings.push(warning('tabs', 'firefox_container_metadata_missing', 'Container metadata is missing; container identity remains isolated.', sourceId))
      if (tab.hidden === true) warnings.push(warning('tabs', 'firefox_hidden_tab', 'Hidden tab retained with metadata; destination must explicitly support its visibility.', sourceId))
      const rawGroupId = id(tab.groupId)
      const groupId = rawGroupId === undefined ? undefined : groupIds.get(rawGroupId)
      if (tab.groupId !== undefined && rawGroupId === undefined) warnings.push(warning('tabs', 'firefox_tab_group_invalid', 'Malformed source group identity was not restored.', sourceId))
      if (rawGroupId !== undefined && !groupId) warnings.push(warning('tabs', 'firefox_group_missing', 'Source group is missing; no replacement group was synthesized.', sourceId))
      if (['pinned', 'hidden'].some(key => tab[key] !== undefined && typeof tab[key] !== 'boolean')) warnings.push(warning('tabs', 'firefox_tab_presentation_invalid', 'Malformed pin/visibility state retained in metadata but not interpreted.', sourceId))
      const tabIndex = data.tabs.length
      const active = selectedIndex === position
      data.tabs.push({ sourceId, windowId, url: activeEntry!.url as string, title: text(activeEntry!.title),
        pinned: tab.pinned === true, sourceRole: tab.pinned === true ? 'pinned' : 'tab', active, groupId,
        navigationHistory: { activeIndex: mappedActive, entries: history }, scope,
        requiresIsolatedDestination: scope.requiresIsolatedDestination,
        metadata: { firefox: { sourceOrder: position, sourceTabId: tab.id, sourceGroupId: rawGroupId,
          sourceNavigationIndex: activeIndex, hidden: tab.hidden === true, rawHidden: tab.hidden, rawPinned: tab.pinned, lastAccessed: tab.lastAccessed,
          scope, container: containers.find(c => c.userContextId === scope.userContextId) } } })
      windowRecord.tabIndexes.push(tabIndex)
      if (active && w === selectedWindow - 1) data.activeTabIndex = tabIndex
      if (groupId) data.groups.find(group => group.id === groupId)!.tabIndexes.push(tabIndex)
    }
    if (Array.isArray(window._closedTabs) && window._closedTabs.length) warnings.push(warning('tabs', 'firefox_closed_tabs_unsupported', 'Closed tabs are not imported as open tabs.', windowId))
  }
  if (Array.isArray(top._closedWindows) && top._closedWindows.length) warnings.push(warning('tabs', 'firefox_closed_windows_unsupported', 'Closed windows are not imported as open windows.'))
  return result(data, warnings, skipped)
}

/** Newest usable session wins; corrupt newer candidates are explicitly reported. */
export function readFirefoxSession(profilePath: string): FirefoxReadResult<FirefoxSession> {
  const warnings: FirefoxWarning[] = []
  let containers: FirefoxContainer[] = []
  try {
    const parsed = parseFirefoxContainers(JSON.parse(readBounded(join(profilePath, 'containers.json'), 4 * 1024 * 1024).toString('utf8')))
    containers = parsed.data
    warnings.push(...parsed.warnings)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push(warning('tabs', 'firefox_containers_unreadable', 'containers.json is malformed or inaccessible; scoped tabs remain isolated.'))
  }
  const names = ['sessionstore.jsonlz4', 'sessionstore-backups/recovery.jsonlz4', 'sessionstore-backups/recovery.baklz4', 'sessionstore-backups/previous.jsonlz4']
  try {
    for (const name of readdirSync(join(profilePath, 'sessionstore-backups'))) {
      if (/^upgrade\.jsonlz4-[\w.-]+$/.test(name)) names.push(`sessionstore-backups/${name}`)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push(warning('tabs', 'firefox_backups_unreadable', 'Session backup directory is inaccessible.'))
  }
  const candidates: Array<{ path: string; modified: number }> = []
  for (const name of names) {
    const path = join(profilePath, name)
    try {
      const info = statSync(path)
      if (!info.isFile()) throw new Error('Not a session file')
      candidates.push({ path, modified: info.mtimeMs })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push({ ...warning('tabs', 'firefox_session_unreadable', 'Session candidate is inaccessible or is not a file.'), path })
    }
  }
  candidates.sort((a, b) => b.modified - a.modified)
  for (const candidate of candidates) {
    try {
      const compressed = readBounded(candidate.path, FIREFOX_MAX_SESSION_BYTES + 300_000)
      const parsed = parseFirefoxSession(JSON.parse(decodeFirefoxMozLz4(compressed).toString('utf8')), `firefox:${resolve(profilePath)}`, containers)
      parsed.data.sourceFile = candidate.path
      return result(parsed.data, [...warnings, ...parsed.warnings], parsed.skippedCount)
    } catch {
      warnings.push({ ...warning('tabs', 'firefox_session_candidate_invalid', 'Session candidate was malformed or unreadable; tried the next backup.'), path: candidate.path })
    }
  }
  const failed = unavailable(emptySession(), 'tabs', profilePath)
  failed.warnings.unshift(...warnings)
  return failed
}

const bookmarkRoles: Record<string, string> = { root________: 'root', toolbar_____: 'toolbar', menu________: 'menu', unfiled_____: 'other', mobile______: 'mobile', tags________: 'tags' }

export function parseFirefoxBookmarkRows(rows: FirefoxSqliteRow[], sourceIdentity = 'firefox-bookmarks'): FirefoxReadResult<FirefoxBookmark[]> {
  const warnings: FirefoxWarning[] = []
  let skipped = 0
  const byId = new Map<string, FirefoxSqliteRow>()
  const children = new Map<string, FirefoxSqliteRow[]>()
  for (const row of rows) {
    const key = id(row.id)
    if (key === undefined || byId.has(key) || id(row.parent) === undefined) {
      skipped++
      warnings.push(warning('bookmarks', 'firefox_bookmark_invalid', 'Malformed or duplicate bookmark identity was skipped.'))
      continue
    }
    byId.set(key, row)
    const parent = id(row.parent)!
    const siblings = children.get(parent)
    if (siblings) siblings.push(row)
    else children.set(parent, [row])
    if (integer(row.position) === undefined || Number(row.position) < 0) warnings.push(warning('bookmarks', 'firefox_bookmark_position_invalid', 'Missing or malformed source position; source row order breaks ties.', `${sourceIdentity}:${key}`))
  }
  const roots = [...byId.values()].filter(row => row.guid === 'root________')
  if (roots.length !== 1) throw new Error('Firefox bookmark root missing or ambiguous')
  for (const siblings of children.values()) siblings.sort((a, b) => (number(a.position) ?? 0) - (number(b.position) ?? 0))
  const visited = new Set<string>([id(roots[0]!.id)!])
  const build = (parent: string, depth: number): FirefoxBookmark[] => {
    const out: FirefoxBookmark[] = []
    for (const row of children.get(parent) ?? []) {
      const key = id(row.id)!
      const sourceId = `${sourceIdentity}:${key}`
      if (visited.has(key) || depth >= 64) {
        warnings.push(warning('bookmarks', 'firefox_bookmark_cycle_or_depth', 'Cyclic or excessively deep bookmark branch was skipped.', sourceId))
        continue
      }
      visited.add(key)
      const type = row.type === 1 ? 'bookmark' : row.type === 2 ? 'folder' : row.type === 3 ? 'separator' : undefined
      if (!type || (type === 'bookmark' && !text(row.url))) {
        skipped++
        warnings.push(warning('bookmarks', 'firefox_bookmark_type_invalid', 'Unsupported or malformed bookmark record was skipped.', sourceId))
        continue
      }
      const added = number(row.dateAdded)
      let dateAdded: string | undefined
      if (added !== undefined && Math.abs(added / 1000) <= 8.64e15) dateAdded = new Date(added / 1000).toISOString()
      const node: FirefoxBookmark = { sourceId, id: sourceId, guid: text(row.guid), type,
        title: text(row.title) ?? '', url: text(row.url), dateAdded,
        role: bookmarkRoles[text(row.guid) ?? ''], metadata: { sourceParentId: parent, sourcePosition: row.position, sourceGuid: row.guid } }
      if (type === 'folder') node.children = build(key, depth + 1)
      if (type === 'separator' || node.url?.startsWith('place:') || node.role === 'tags') {
        warnings.push(warning('bookmarks', 'firefox_bookmark_semantics_unsupported', 'Separator, smart query, or tag hierarchy retained as metadata; destination support is required.', sourceId))
      }
      out.push(node)
    }
    return out
  }
  const data = build(id(roots[0]!.id)!, 0)
  const unreachable = byId.size - visited.size
  if (unreachable) {
    skipped += unreachable
    warnings.push(warning('bookmarks', 'firefox_bookmarks_unreachable', `${unreachable} orphaned, cyclic, or too-deep bookmark records were not attached to a synthetic folder.`))
  }
  return result(data, warnings, skipped)
}

export function readFirefoxBookmarks(profilePath: string, options: FirefoxReaderOptions = {}): FirefoxReadResult<FirefoxBookmark[]> {
  const path = join(profilePath, 'places.sqlite')
  try {
    return (options.sqliteReader ?? readFirefoxSqliteSnapshot)(path, query => {
      requireColumns(query, 'moz_bookmarks', ['id', 'type', 'parent', 'position', 'title', 'dateAdded', 'guid', 'fk'])
      requireColumns(query, 'moz_places', ['id', 'url'])
      return parseFirefoxBookmarkRows(query(
      'SELECT b.id,b.type,b.parent,b.position,b.title,b.dateAdded,b.guid,p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON b.fk=p.id ORDER BY b.parent,b.position,b.id',
      ), `firefox:${resolve(profilePath)}:bookmark`)
    })
  } catch { return unavailable([], 'bookmarks', path) }
}

/** Converter drops only explicitly unsupported semantics, returning their count. */
export function firefoxBookmarksForDestination(nodes: FirefoxBookmark[]): FirefoxReadResult<ExtractedBookmarkNode[]> {
  const warnings: FirefoxWarning[] = []
  let skipped = 0
  const count = (node: FirefoxBookmark): number => 1 + (node.children ?? []).reduce((sum, child) => sum + count(child), 0)
  const convert = (nodes: FirefoxBookmark[]): ExtractedBookmarkNode[] => nodes.flatMap<ExtractedBookmarkNode>(node => {
    if (node.type === 'separator' || node.role === 'tags' || node.url?.startsWith('place:')) {
      skipped += count(node)
      warnings.push(warning('bookmarks', 'firefox_bookmark_destination_unsupported', 'Native bookmark destination cannot preserve this source semantic; record skipped.', node.sourceId))
      return []
    }
    const common = { id: node.sourceId, title: node.title, dateAdded: node.dateAdded, source: 'firefox',
      role: node.role, metadata: { ...node.metadata } }
    return node.type === 'folder'
      ? [{ ...common, type: 'folder' as const, children: convert(node.children ?? []) }]
      : [{ ...common, type: 'bookmark' as const, url: node.url! }]
  })
  return result(convert(nodes), warnings, skipped)
}

export function parseFirefoxHistoryRows(places: FirefoxSqliteRow[], visits: FirefoxSqliteRow[], sourceIdentity = 'firefox-history'): FirefoxReadResult<FirefoxHistoryEntry[]> {
  const data: FirefoxHistoryEntry[] = []
  const warnings: FirefoxWarning[] = []
  const byId = new Map<string, FirefoxHistoryEntry>()
  let skipped = 0
  for (const place of places) {
    const key = id(place.id)
    if (key === undefined || !text(place.url) || byId.has(key)) {
      skipped++
      warnings.push(warning('history', 'firefox_history_place_invalid', 'Malformed or ambiguous history place was skipped.'))
      continue
    }
    const entry: FirefoxHistoryEntry = { id: `${sourceIdentity}:place:${key}`, sourceId: `${sourceIdentity}:place:${key}`,
      url: place.url as string, title: text(place.title), visitCount: number(place.visit_count), hidden: place.hidden === 1,
      lastVisitTime: number(place.last_visit_date) === undefined ? undefined : Number(place.last_visit_date) / 1000,
      visits: [], metadata: { sourcePlaceId: key, sourceGuid: place.guid, typed: place.typed } }
    byId.set(key, entry)
    data.push(entry)
  }
  const seen = new Set<string>()
  for (const visit of visits) {
    const key = id(visit.id)
    const entry = byId.get(id(visit.place_id) ?? '')
    const date = number(visit.visit_date)
    if (!entry || key === undefined || date === undefined || seen.has(key)) {
      skipped++
      warnings.push(warning('history', 'firefox_history_visit_invalid', 'Malformed, orphaned, or duplicate visit was skipped.'))
      continue
    }
    seen.add(key)
    entry.visits!.push({ id: `${sourceIdentity}:visit:${key}`, visitTime: date / 1000,
      transition: number(visit.visit_type), fromVisitId: id(visit.from_visit) && visit.from_visit !== 0 ? `${sourceIdentity}:visit:${id(visit.from_visit)}` : undefined })
  }
  return result(data, warnings, skipped)
}

export function readFirefoxHistory(profilePath: string, options: FirefoxReaderOptions = {}): FirefoxReadResult<FirefoxHistoryEntry[]> {
  const path = join(profilePath, 'places.sqlite')
  try {
    return (options.sqliteReader ?? readFirefoxSqliteSnapshot)(path, query => {
      requireColumns(query, 'moz_places', ['id', 'url', 'title', 'visit_count', 'last_visit_date'])
      requireColumns(query, 'moz_historyvisits', ['id', 'place_id', 'visit_date', 'visit_type', 'from_visit'])
      return parseFirefoxHistoryRows(
      query('SELECT * FROM moz_places WHERE visit_count > 0 OR EXISTS (SELECT 1 FROM moz_historyvisits v WHERE v.place_id=moz_places.id) ORDER BY id'),
      query('SELECT * FROM moz_historyvisits ORDER BY visit_date,id'), `firefox:${resolve(profilePath)}:history`,
      )
    })
  } catch { return unavailable([], 'history', path) }
}

export function parseFirefoxCookieRows(rows: FirefoxSqliteRow[], sourceIdentity = 'firefox-cookies', now = Date.now()): FirefoxReadResult<FirefoxCookie[]> {
  const data: FirefoxCookie[] = []
  const warnings: FirefoxWarning[] = []
  let skipped = 0
  for (const [index, row] of rows.entries()) {
    const sourceId = `${sourceIdentity}:${id(row.id) ?? `row:${index}`}`
    const expiry = number(row.expiry)
    if (!text(row.host) || typeof row.name !== 'string' || typeof row.value !== 'string' || typeof row.path !== 'string' || !row.path.startsWith('/') || expiry === undefined ||
        ![0, 1].includes(row.isSecure as number) || ![0, 1].includes(row.isHttpOnly as number)) {
      skipped++
      warnings.push(warning('cookies', 'firefox_cookie_invalid', 'Malformed cookie record was skipped.', sourceId))
      continue
    }
    const expiresAt = expiry > 100_000_000_000 ? expiry : expiry * 1000
    if (expiresAt > 0 && expiresAt <= now) { skipped++; continue }
    const scope = parseFirefoxOriginAttributes(row.originAttributes)
    if (row.originAttributes === undefined || row.originAttributes === null) {
      scope.requiresIsolatedDestination = true
      scope.reasons.push('missing-origin-attributes-column')
    }
    if (scope.requiresIsolatedDestination) warnings.push(warning('cookies', 'firefox_cookie_scope_requires_destination', 'Cookie retained with source scope; do not write to a default cookie jar without a matching isolated destination.', sourceId))
    const secure = row.isSecure === 1
    const differs = row.rawSameSite !== undefined && row.rawSameSite !== null && row.rawSameSite !== row.sameSite
    const sameSite = differs ? 'unspecified' : row.sameSite === 0 ? secure ? 'no_restriction' : 'unspecified'
      : row.sameSite === 1 ? 'lax' : row.sameSite === 2 ? 'strict' : 'unspecified'
    if (row.sameSite !== undefined && ![0, 1, 2].includes(Number(row.sameSite))) warnings.push(warning('cookies', 'firefox_cookie_samesite_unknown', 'Unknown Firefox SameSite value retained in metadata; normalized to unspecified.', sourceId))
    data.push({ sourceId, host: row.host as string, name: row.name, value: row.value, path: row.path,
      secure, httpOnly: row.isHttpOnly === 1, persistent: expiry > 0, hasExpire: expiry > 0,
      expiresAt: expiry > 0 ? expiresAt : undefined,
      createdAt: number(row.creationTime) === undefined ? undefined : Number(row.creationTime) / 1000,
      lastAccessedAt: number(row.lastAccessed) === undefined ? undefined : Number(row.lastAccessed) / 1000,
      sameSite, scope, requiresIsolatedDestination: scope.requiresIsolatedDestination,
      metadata: { originAttributes: row.originAttributes, sameSite: row.sameSite, rawSameSite: row.rawSameSite, schemeMap: row.schemeMap } })
  }
  if (skipped) warnings.push(warning('cookies', 'firefox_cookies_skipped', `${skipped} expired or malformed cookies were skipped.`))
  return result(data, warnings, skipped)
}

export function readFirefoxCookies(profilePath: string, options: FirefoxReaderOptions & { now?: number } = {}): FirefoxReadResult<FirefoxCookie[]> {
  const path = join(profilePath, 'cookies.sqlite')
  try {
    return (options.sqliteReader ?? readFirefoxSqliteSnapshot)(path, query => {
      requireColumns(query, 'moz_cookies', ['id', 'host', 'name', 'value', 'path', 'expiry', 'isSecure', 'isHttpOnly'])
      return parseFirefoxCookieRows(
      query('SELECT * FROM moz_cookies ORDER BY id'), `firefox:${resolve(profilePath)}:cookie`, options.now,
      )
    })
  } catch { return unavailable([], 'cookies', path) }
}

function requireColumns(query: FirefoxSqliteQuery, table: string, required: string[]): void {
  // Table names are hard-coded above, never profile-supplied identifiers.
  const columns = new Set(query(`PRAGMA table_info(${table})`).map(row => row.name))
  if (required.some(name => !columns.has(name))) throw new Error('Unsupported Firefox SQLite schema')
}

/** No login/key database access: there is no approved native NSS bridge yet. */
export function firefoxPasswordCapability(): FirefoxReadResult<never[]> {
  return { data: [], status: 'unavailable', skippedCount: 0, warnings: [warning('passwords', 'firefox_nss_native_unavailable',
    'Firefox credentials require a native NSS/key4.db bridge with primary-password consent, legacy/PBES2 key unwrap, and logins.json plus logins.db support. This build does not read or decrypt those stores.')] }
}

export type FirefoxProfileReadOptions = FirefoxReaderOptions & {
  stores: Partial<Record<'tabs' | 'bookmarks' | 'history' | 'cookies' | 'passwords', boolean>>
}

/** Every surface is opt-in. NSS failure never gates independent stores. */
export function readFirefoxProfile(profilePath: string, options: FirefoxProfileReadOptions) {
  return {
    tabs: options.stores.tabs === true ? readFirefoxSession(profilePath) : notRequested(emptySession()),
    bookmarks: options.stores.bookmarks === true ? readFirefoxBookmarks(profilePath, options) : notRequested<FirefoxBookmark[]>([]),
    history: options.stores.history === true ? readFirefoxHistory(profilePath, options) : notRequested<FirefoxHistoryEntry[]>([]),
    cookies: options.stores.cookies === true ? readFirefoxCookies(profilePath, options) : notRequested<FirefoxCookie[]>([]),
    passwords: options.stores.passwords === true ? firefoxPasswordCapability() : notRequested<never[]>([]),
  }
}
