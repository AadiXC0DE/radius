// Dia's cleartext v1 container format; exercised against Yab's Apache-2.0
// synthetic profile/window fixtures. No app automation or Keychain access.
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { readChromiumSession, type ChromiumReadResult } from './chromium-reader.js'
import { chromiumSessionForImport } from './chromium-import-policy.js'
import type { ExtractedTabsSnapshot, ProfileExtractorWarning } from './types.js'

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined
const string = (value: unknown): string | undefined => typeof value === 'string' && value.length > 0 ? value : undefined
const warning = (code: string, message: string): ProfileExtractorWarning => ({ code, message, browser: 'dia', surface: 'tabs', recoverable: true })
const empty = (): ExtractedTabsSnapshot => ({ version: 1, tabs: [], groups: [], activeTabIndex: null })

export function parseDiaProfileContainers(raw: unknown, profileDirectoryName: string): ChromiumReadResult<ExtractedTabsSnapshot | null> {
  const top = object(raw)
  if (top?.version !== 1 || !Array.isArray(top.containers)) return { status: 'unsupported', value: null,
    warnings: [warning('dia_containers_unsupported', 'Dia containers are not a supported version-1 snapshot.')] }
  const snapshot = empty(), warnings: ProfileExtractorWarning[] = []
  let visited = 0
  const warn = (code: string, message: string): void => { if (!warnings.some(w => w.code === code)) warnings.push(warning(code, message)) }
  const containers = top.containers
  if (containers.length > 10000) return { status: 'error', value: null, warnings: [warning('dia_containers_limit', 'Dia container count exceeds the read limit.')] }
  for (const [ordinal, value] of containers.entries()) {
    const container = object(value), id = object(container?.id)
    const owners = [id?.profileID, object(id?.profile)?._0, container?.profileID].filter(v => v !== undefined)
    // Never alias Default to Profile 1, or treat an absent/ambiguous owner as
    // belonging to every profile. Display names and matching URLs aren't identity.
    if (!container || owners.length === 0 || owners.some(owner => typeof owner !== 'string') || new Set(owners).size !== 1) {
      warn('dia_container_owner_invalid', 'A Dia container has no unambiguous profile owner and was not imported.'); continue
    }
    if (owners[0] !== profileDirectoryName) continue
    const descriptor = object(id?.container)
    const kinds = Object.keys(descriptor ?? {})
    const kind = kinds[0]
    if (kinds.length !== 1 || !['window', 'favorites', 'pinned', 'topApp'].includes(kind!)) {
      warn('dia_container_kind_unsupported', 'An owned Dia container has an unsupported kind and was not imported.'); continue
    }
    if (!Array.isArray(container.tabs)) {
      warn('dia_container_tabs_invalid', 'An owned Dia container has no valid tab list.'); continue
    }
    const sourceWindowId = kind === 'window' ? string(object(descriptor!.window)?._0) ?? string(descriptor!.window) : undefined
    const windowId = JSON.stringify(['dia', profileDirectoryName, kind, sourceWindowId ?? ordinal])
    const role = kind === 'window' ? 'tab' : kind === 'pinned' ? 'pinned' : 'favorite'
    function visit(entry: unknown, path: number[], depth: number, inheritedTitle?: string): void {
      if (++visited > 100000 || depth > 64) { warn('dia_tab_limit', 'Dia tab structure exceeds the traversal limit; some entries were not imported.'); return }
      const tab = object(entry)
      if (!tab) { warn('dia_tab_invalid', 'A Dia tab record is malformed.'); return }
      const variant = object(tab.variant), web = object(variant?.webContent)
      const content = object(web?._0) ?? web
      const url = string(content?.url) ?? string(content?._0) ?? (!variant ? string(tab.url) : undefined)
      if (url) {
        snapshot.tabs.push({ url, title: string(content?.title) ?? string(tab.title) ?? inheritedTitle ?? '',
          sourceId: JSON.stringify(['dia', profileDirectoryName, ordinal, ...path]), windowId, sourceRole: role,
          pinned: role !== 'tab', metadata: { dia: { profileDirectoryName, containerOrdinal: ordinal,
            ...(sourceWindowId ? { sourceWindowId } : {}), ...(string(tab.id) ? { sourceTabId: tab.id } : {}) } } })
        return
      }
      if (Array.isArray(tab.contents)) {
        if (tab.contents.length > 1) warn('dia_panes_flattened', 'Dia content panes are retained as separate tabs; their layout is not restored by this reader.')
        for (const [index, child] of tab.contents.entries()) {
          if (visited > 100000) break
          visit(child, [...path, index], depth + 1, string(tab.title) ?? inheritedTitle)
        }
      } else warn('dia_tab_kind_unsupported', 'A Dia tab has no supported web content and was not imported.')
    }
    for (const [index, tab] of container.tabs.entries()) {
      if (visited > 100000) break
      visit(tab, [index], 0)
    }
  }
  const mapped = chromiumSessionForImport(snapshot)
  warnings.push(...mapped.warnings)
  // Even an empty authoritative snapshot must block resurrection from Sessions.
  return { status: warnings.length ? 'partial' : 'complete', value: mapped.snapshot ?? empty(), warnings }
}

function readContainers(path: string): unknown {
  if (!lstatSync(path).isFile()) throw new Error('Not a regular Dia container file')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || before.size > 64 * 1024 * 1024) throw new Error('Dia container file exceeds limit')
    const bytes = Buffer.alloc(before.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!count) throw new Error('Dia containers changed during read')
      offset += count
    }
    const after = fstatSync(fd)
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('Dia containers changed during read')
    return JSON.parse(bytes.toString('utf8'))
  } finally { closeSync(fd) }
}

/** Prefer the current container snapshot. Only absent/unreadable/unsupported
 * containers fall back to the selected account's Chromium session, with diagnostics. */
export function readDiaSession(profilePath: string, userDataPath = dirname(profilePath)): ChromiumReadResult<ExtractedTabsSnapshot | null> {
  if (resolve(dirname(profilePath)) !== resolve(userDataPath)) return { status: 'error', value: null,
    warnings: [warning('dia_profile_root_mismatch', 'The selected Dia profile does not belong to the supplied user-data root. No substitute profile was read.')] }
  const path = join(dirname(userDataPath), 'StorableProfileContainers.json')
  let containers: ChromiumReadResult<ExtractedTabsSnapshot | null> | undefined
  try { containers = { ...parseDiaProfileContainers(readContainers(path), basename(profilePath)), sourcePath: path } }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') containers = { status: 'error', value: null, sourcePath: path,
      warnings: [warning('dia_containers_unreadable', 'Dia containers are malformed, inaccessible, changing, or exceed the read limit.')] }
  }
  if (containers?.value) return containers
  const fallback = readChromiumSession(profilePath)
  const mapped = chromiumSessionForImport(fallback.value)
  const warnings = [...(containers?.warnings ?? []), ...fallback.warnings, ...mapped.warnings]
  if (containers && fallback.value) warnings.push(warning('dia_containers_session_fallback', 'Using the selected Dia account’s Chromium session because its container file could not be read.'))
  return { ...fallback, value: mapped.snapshot ?? (fallback.value?.tabs.length === 0 ? empty() : null), warnings,
    status: fallback.value ? warnings.length ? 'partial' : fallback.status : containers?.status ?? fallback.status }
}
