// SPDX-License-Identifier: Apache-2.0
// Adapted from Ardia, Copyright 2026 Mantra Patel, commit
// 7680d16979b3df05ea568933516e5fe4bfdcd540: packages/import/ios/Core/ArcSidebar.swift,
// packages/expo-windows/src/import/arcSidebar.ts and apps/browser/src/state/import/
// {sidebarPlan.ts,apply.ts,arcTheme.ts}. Radius changes: identity/owner-safe plans,
// one-level groups, diagnostic reporting and no URL deduplication or native writes.
// Ardia's own source is Apache-2.0 per its NOTICE; no Helium engine code is used.
import type { ExtractedTab, ExtractedTabGroup, ExtractedTabsSnapshot, ProfileExtractorWarning } from './types.js'

type Json = Record<string, unknown>
type Role = 'favorite' | 'pinned' | 'tab'
export type ArcPresentationStatus = 'complete' | 'partial' | 'failed'
export interface ArcPresentation extends Record<string, unknown> {
  format: 'arc-presentation-v1'
  spaceId: string
  profileDirectoryName: string | null
  color?: string
  colors?: string[]
  emoji?: string
  icon?: string
  /** Bounded, canonical Arc source theme; not a Radius look. */
  theme?: Json
}
export interface ArcPresentationSpace {
  id: string
  name: string
  profileDirectoryName: string | null
  sourceOrder: number
  snapshot: ExtractedTabsSnapshot
  presentation: ArcPresentation
  warnings: ProfileExtractorWarning[]
}
export interface ArcPresentationFavorites {
  profileDirectoryName: string
  snapshot: ExtractedTabsSnapshot
  warnings: ProfileExtractorWarning[]
}
export interface ArcPresentationResult {
  status: ArcPresentationStatus
  spaces: ArcPresentationSpace[]
  favorites: ArcPresentationFavorites[]
  warnings: ProfileExtractorWarning[]
}
export interface ArcPresentationSelection {
  status: ArcPresentationStatus
  snapshot: ExtractedTabsSnapshot | null
  presentation?: ArcPresentation
  warnings: ProfileExtractorWarning[]
}

const obj = (v: unknown): Json | undefined => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Json : undefined
const str = (v: unknown): string | undefined => typeof v === 'string' ? v : undefined
const nonempty = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v : undefined
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const own = (v: Json, key: string): boolean => Object.prototype.hasOwnProperty.call(v, key)
const emptySnapshot = (): ExtractedTabsSnapshot => ({ version: 1, tabs: [], groups: [], splits: [], activeTabIndex: null })
const issue = (code: string, message: string, surface: ProfileExtractorWarning['surface'] = 'tabs'): ProfileExtractorWarning =>
  ({ code: `arc_${code}`, message, browser: 'arc', surface, recoverable: true })
const identity = (...parts: string[]): string => `arc:${JSON.stringify(parts)}`
/** Arc writes each item and space after its own id: [id, record, id, record, …]. The id entry carries nothing the record lacks. */
const isRecordKey = (values: unknown[], index: number): boolean =>
  typeof values[index] === 'string' && values[index] === obj(values[index + 1])?.id

/** Never interpret an unknown explicit owner as Default or accept paths as basenames. */
function profileDirectory(value: unknown, depth = 0): string | undefined {
  const d = obj(value)
  if (!d || depth > 3) return undefined
  const custom = obj(obj(d.custom)?._0)
  if (own(d, 'default') && !own(d, 'custom') && (obj(d.default) || d.default === true || d.default === 'default')) return 'Default'
  if (own(d, 'default')) return undefined
  const name = nonempty(custom?.directoryBasename) ?? nonempty(custom?.profileDirectory)
  if (name && name !== '.' && name !== '..' && !/[\\/:\x00-\x1f\x7f]/.test(name) && name === name.trim()) return name
  return own(d, 'profile') ? profileDirectory(d.profile, depth + 1) : undefined
}

function pairs(value: unknown, label: string, warnings: ProfileExtractorWarning[]): [unknown, unknown][] {
  if (value === undefined) return []
  if (!Array.isArray(value)) { warnings.push(issue('invalid_pairs', `${label} is not an array.`)); return [] }
  if (value.length % 2) warnings.push(issue('invalid_pairs', `${label} has an unmatched entry.`))
  const out: [unknown, unknown][] = []
  for (let i = 0; i + 1 < value.length; i += 2) out.push([value[i], value[i + 1]])
  return out
}

function rootsOf(space: Json, warnings: ProfileExtractorWarning[]): { id: string; role: Role }[] {
  const roots: { id: string; role: Role }[] = []
  for (const field of ['newContainerIDs', 'containerIDs']) {
    for (const [marker, value] of pairs(space[field], field, warnings)) {
      const keys = obj(marker) ? Object.keys(marker as Json) : []
      const label = str(marker) ?? (keys.length === 1 ? keys[0] : undefined)
      const id = nonempty(value)
      if (!id || (label !== 'pinned' && label !== 'unpinned')) {
        warnings.push(issue('unsupported_container', `Space ${str(space.id) ?? '?'} has an unsupported ${field} entry.`))
        continue
      }
      const role = label === 'pinned' ? 'pinned' : 'tab'
      if (!roots.some(r => r.id === id && r.role === role)) roots.push({ id, role })
    }
  }
  // Pinned sidebar section precedes ordinary tabs, while order within each stays intact.
  return [...roots.filter(r => r.role === 'pinned'), ...roots.filter(r => r.role === 'tab')]
}

function mainContainer(values: unknown[]): Json | undefined {
  const boxes = values.map(v => obj(v) ?? {})
  const holds = (v: Json): boolean => own(v, 'spaces') || own(v, 'items')
  for (const box of boxes) {
    const global = obj(box.global)
    const payload = obj(global?._0) ?? global
    if (payload && holds(payload)) return payload
  }
  return boxes.find((v, i) => holds(v) && i > 0 && own(boxes[i - 1]!, 'global'))
    ?? boxes.find((v, i) => holds(v) && !(i > 0 && own(boxes[i - 1]!, 'littleBrowser')) && !own(v, 'littleBrowser'))
}

/** Bounded defensive copy. Every truncation/rejection is reported by the caller. */
function boundedTheme(value: unknown): { theme?: Json; changed: boolean } {
  let nodes = 2048, bytes = 64 * 1024, changed = false
  const active = new Set<object>()
  const walk = (v: unknown, depth: number): unknown => {
    if (--nodes < 0 || (bytes -= 8) < 0 || depth >= 12) { changed = true; return undefined }
    if (v === null || typeof v === 'boolean' || finite(v)) return v
    if (typeof v === 'string') {
      let out = '', length = 0
      for (const char of v) { const n = Buffer.byteLength(char); if (length + n > 256) break; out += char; length += n }
      changed ||= out !== v
      bytes -= length
      return out
    }
    if (!v || typeof v !== 'object' || active.has(v)) { changed = true; return undefined }
    active.add(v)
    let out: unknown
    if (Array.isArray(v)) {
      changed ||= v.length > 4
      out = v.slice(0, 4).map(x => walk(x, depth + 1)).filter(x => x !== undefined)
    } else {
      const keys = Object.keys(v).sort()
      if (keys.length > 32) { changed = true; active.delete(v); return undefined }
      const entries: [string, unknown][] = []
      for (const key of keys) {
        const length = Buffer.byteLength(key)
        if (length > 256) { changed = true; continue }
        bytes -= length
        const child = walk((v as Json)[key], depth + 1)
        if (child !== undefined) entries.push([key, child])
      }
      out = Object.fromEntries(entries)
    }
    active.delete(v)
    return out
  }
  const theme = obj(walk(value, 0))
  if (nodes < 0 || bytes < 0 || !theme || Buffer.byteLength(JSON.stringify(theme)) > 64 * 1024) return { changed: true }
  return { theme, changed }
}
function color(v: unknown): string | undefined {
  const c = obj(v)
  if (!c || !finite(c.red) || !finite(c.green) || !finite(c.blue)) return undefined
  return '#' + [c.red, c.green, c.blue].map(n => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}
function findValue(v: unknown, predicate: (value: unknown) => unknown, depth = 0): unknown {
  if (depth >= 12) return undefined
  const found = predicate(v)
  if (found !== undefined) return found
  const record = obj(v)
  const children = Array.isArray(v) ? v : record ? Object.keys(record).sort().map(k => record[k]) : []
  for (const child of children) { const nested = findValue(child, predicate, depth + 1); if (nested !== undefined) return nested }
  return undefined
}
function appearance(space: Json, owner: string | null, warnings: ProfileExtractorWarning[]): ArcPresentation {
  const result: ArcPresentation = { format: 'arc-presentation-v1', spaceId: str(space.id)!, profileDirectoryName: owner }
  const info = obj(space.customInfo)
  if (space.customInfo !== undefined && !info) warnings.push(issue('invalid_appearance', 'Space customInfo is not an object.', 'preferences'))
  const icon = obj(info?.iconType)
  let emoji = nonempty(icon?.emoji_v2) ?? nonempty(icon?.emoji)
  const scalar = icon?.emoji
  if (!emoji && finite(scalar) && Number.isInteger(scalar) && scalar >= 0 && scalar <= 0x10ffff && !(scalar >= 0xd800 && scalar <= 0xdfff)) emoji = String.fromCodePoint(scalar)
  if (emoji) result.emoji = emoji
  if (nonempty(icon?.icon)) result.icon = str(icon?.icon)
  if (info?.iconType !== undefined && !emoji && !result.icon) warnings.push(issue('unsupported_icon', `Space ${result.spaceId} has an unsupported icon.`, 'preferences'))
  if (info?.windowTheme !== undefined) {
    const bounded = boundedTheme(info.windowTheme)
    if (bounded.changed) warnings.push(issue('theme_bounded', `Space ${result.spaceId} theme exceeded supported bounds or contained invalid values.`, 'preferences'))
    if (bounded.theme) {
      result.theme = bounded.theme
      result.color = color(obj(bounded.theme.primaryColorPalette)?.midTone) ?? str(findValue(bounded.theme, color))
      const base = findValue(bounded.theme, v => Array.isArray(obj(v)?.baseColors) ? obj(v)!.baseColors : undefined)
      const colors = Array.isArray(base) ? base.map(v => str(findValue(v, color))).filter((c): c is string => c !== undefined) : []
      if (colors.length) result.colors = colors
      if (!result.color) warnings.push(issue('unsupported_theme', `Space ${result.spaceId} theme has no supported RGB colors; source retained.`, 'preferences'))
    }
  }
  return result
}

class ItemIndex {
  readonly items = new Map<string, Json>()
  readonly adopted = new Map<string, string[]>()
  readonly referenced = new Set<string>()
  readonly owners = new Map<string, Set<string>>()
  constructor(values: unknown[], readonly warnings: ProfileExtractorWarning[]) {
    for (const [position, value] of values.entries()) {
      if (isRecordKey(values, position)) continue
      const item = obj(value), id = nonempty(item?.id)
      if (!item || !id) { warnings.push(issue('invalid_item', 'An Arc item has no usable identity.')); continue }
      if (this.items.has(id)) warnings.push(issue('duplicate_item_id', `Repeated item identity ${id}; last source record retained.`))
      this.items.set(id, item)
    }
    for (const [id, item] of this.items) {
      const parent = nonempty(item.parentID)
      if (parent && parent !== id && this.items.has(parent)) this.adopted.set(parent, [...(this.adopted.get(parent) ?? []), id])
    }
  }
  children(id: string, role: Role, warnings?: ProfileExtractorWarning[]): string[] {
    const value = this.items.get(id)?.childrenIds
    if (value !== undefined && !Array.isArray(value)) warnings?.push(issue('invalid_children', `Item ${id} childrenIds is not an array.`))
    const children: string[] = []
    for (const v of Array.isArray(value) ? value : []) {
      if (typeof v !== 'string') { warnings?.push(issue('invalid_children', `Item ${id} has a non-string child.`)); continue }
      children.push(v)
    }
    // Ordinary tabs retain stale parentIDs after archiving. Only the listed
    // children are live there; pinned/favorite containers can recover omitted
    // children. Ownership traversal must use this same rule as collection.
    for (const adopted of role === 'tab' ? [] : this.adopted.get(id) ?? []) {
      if (children.includes(adopted)) continue
      children.push(adopted)
      warnings?.push(issue('parent_reference_recovered', `Item ${adopted} recovered after listed children of ${id} using parentID.`))
    }
    return children
  }
  claim(root: string, owner: string, role: Role): void {
    const stack = [root], seen = new Set<string>()
    while (stack.length) {
      const id = stack.pop()!
      if (seen.has(id) || !this.items.has(id)) continue
      seen.add(id)
      const owners = this.owners.get(id) ?? new Set<string>()
      owners.add(owner); this.owners.set(id, owners)
      stack.push(...this.children(id, role))
    }
  }
}

function collect(index: ItemIndex, roots: { id: string; role: Role }[], owner: string, scope: string, warnings: ProfileExtractorWarning[]): ExtractedTabsSnapshot {
  const snapshot = emptySnapshot(), seen = new Set<string>(), active = new Set<string>()
  const splitMembers = new Set<number>()
  const visit = (id: string, role: Role, folderPath: string[], group: ExtractedTabGroup | undefined, depth: number, root = false): number[] => {
    if (depth >= 64) { warnings.push(issue('depth_limit', `Item ${id} exceeded the 64-level traversal limit; descendants not imported.`)); return [] }
    if (active.has(id)) { warnings.push(issue('item_cycle', `Cycle at item ${id} was not followed.`)); return [] }
    if (seen.has(id)) { warnings.push(issue('repeated_reference', `Repeated reference to item ${id} kept at its first source position.`)); return [] }
    const item = index.items.get(id)
    if (!item) { warnings.push(issue('missing_item', `Referenced item ${id} is missing.`)); return [] }
    index.referenced.add(id)
    if ((index.owners.get(id)?.size ?? 0) > 1) { warnings.push(issue('ambiguous_item_owner', `Item ${id} is referenced by multiple profiles; not assigned to any account.`, 'profiles')); return [] }
    if (item.profile !== undefined && profileDirectory(item.profile) !== owner) { warnings.push(issue('item_owner_mismatch', `Item ${id} does not belong to selected owner ${owner}.`, 'profiles')); return [] }
    seen.add(id); active.add(id)
    const data = obj(item.data) ?? {}, tab = obj(data.tab), split = obj(data.splitView)
    let indexes: number[] = []
    if (tab) {
      const url = nonempty(tab.savedURL) ?? nonempty(tab.url)
      if (!url) warnings.push(issue('missing_tab_url', `Tab ${id} has no usable URL.`))
      else {
        const customTitle = nonempty(item.title), title = str(tab.savedTitle) ?? str(tab.title) ?? ''
        const lastActive = finite(tab.timeLastActiveAt) ? (tab.timeLastActiveAt + 978307200) * 1000 : undefined
        const value: ExtractedTab = { sourceId: id, url, title, sourceRole: role,
          ...(customTitle === undefined ? {} : { customTitle }), ...(group ? { groupId: group.id } : {}),
          pinned: role !== 'tab' && !group,
          metadata: { arc: { sourceProfileDirectory: owner, sourceSpaceId: scope, sourceRole: role, sourceFolderPath: [...folderPath],
            ...(lastActive !== undefined && Number.isFinite(lastActive) ? { lastActive } : {}) } } }
        indexes = [snapshot.tabs.length]; snapshot.tabs.push(value); group?.tabIndexes.push(indexes[0]!)
      }
    } else if (data.tab !== undefined) warnings.push(issue('invalid_tab', `Item ${id} has an invalid tab payload.`))
    let nextGroup = group, path = folderPath
    if (!root && data.list !== undefined && !tab) {
      path = [...folderPath, id]
      if (!group && role !== 'favorite') {
        nextGroup = { id: identity(owner, scope, id), name: nonempty(item.title) ?? 'Folder', collapsed: obj(data.list)?.isCollapsed === true || item.isCollapsed === true,
          createdAt: 0, pinned: role === 'pinned', tabIndexes: [], metadata: { arc: { sourceId: id, sourceFolderPath: path } } }
        snapshot.groups.push(nextGroup)
      } else {
        warnings.push(issue('folder_flattened', `Folder ${id} flattened into ${group ? `top-level group ${group.id}` : 'favorite tiles'}; descendant tab order retained.`, 'tabGroups'))
        const arc = obj(group?.metadata?.arc)
        if (arc) {
          const previous = Array.isArray(arc.flattenedFolders) ? arc.flattenedFolders : []
          arc.flattenedFolders = [...previous, { sourceId: id, name: nonempty(item.title) ?? 'Folder', sourceFolderPath: path,
            collapsed: obj(data.list)?.isCollapsed === true || item.isCollapsed === true }]
        }
      }
      if (!obj(data.list)) warnings.push(issue('invalid_folder', `Folder ${id} has an invalid list payload; readable descendants retained.`, 'tabGroups'))
      if (obj(data.list)?.automaticLiveFolderData !== undefined) warnings.push(issue('live_folder_static', `Live folder ${id} imported as static descendants; automatic updates are unsupported.`, 'tabGroups'))
    }
    if (!root && !tab && data.list === undefined && !split) warnings.push(issue('unsupported_item', `Item ${id} has an unsupported presentation kind; any descendants are retained.`))
    if (tab && index.children(id, role).length) warnings.push(issue('tab_with_children', `Tab ${id} also has child records; all readable descendants retained.`))
    const children = index.children(id, role, warnings)
    const childIndexes = children.map(child => visit(child, role, path, nextGroup, depth + 1))
    indexes.push(...childIndexes.flat())
    if (split) {
      const valid = indexes.length >= 2 && childIndexes.every(panes => panes.length === 1)
        && indexes.every(i => !splitMembers.has(i)) && new Set(indexes.map(i => snapshot.tabs[i]!.groupId)).size === 1
      if (!valid) warnings.push(issue('split_flattened', `Split ${id} cannot be represented as a non-overlapping flat split; tabs and any inner splits retained.`))
      else {
        const orientation = str(split.layoutOrientation)?.toLowerCase()
        if (orientation && orientation !== 'horizontal' && orientation !== 'vertical') warnings.push(issue('split_orientation', `Split ${id} orientation unsupported; horizontal used.`))
        const factors = new Map<string, number>()
        for (const [key, value] of pairs(split.itemWidthFactors, `split ${id} widths`, warnings)) if (typeof key === 'string' && finite(value) && value > 0) factors.set(key, value)
        const weights = children.map(child => factors.get(child))
        const total = weights.reduce<number>((sum, v) => sum + (v ?? 0), 0)
        const sizes = weights.every(finite) && total > 0 && Number.isFinite(total) ? weights.map(n => n! / total) : undefined
        if (split.itemWidthFactors !== undefined && !sizes) warnings.push(issue('split_sizes_unavailable', `Split ${id} has incomplete/invalid widths; sizes left unspecified.`))
        const focus = children.indexOf(str(split.focusItemID) ?? '')
        if (split.focusItemID !== undefined && focus < 0) warnings.push(issue('split_focus_unavailable', `Split ${id} focus does not identify a restored pane.`))
        snapshot.splits!.push({ id: identity(owner, scope, id), axis: orientation === 'vertical' ? 'vertical' : 'horizontal', tabIndexes: indexes,
          ...(sizes ? { sizes } : {}), ...(focus >= 0 ? { activeTabIndex: childIndexes[focus]![0] } : {}) })
        indexes.forEach(i => {
          splitMembers.add(i)
          const arc = obj(snapshot.tabs[i]!.metadata?.arc)
          if (arc) arc.split = { sourceId: id, ...(nonempty(item.title) ? { customTitle: item.title } : {}) }
        })
      }
    } else if (data.splitView !== undefined) warnings.push(issue('invalid_split', `Split ${id} payload is invalid; descendants retained.`))
    active.delete(id)
    return indexes
  }
  for (const root of roots) visit(root.id, root.role, [], undefined, 0, true)
  if (snapshot.tabs.some(tab => tab.sourceRole === 'pinned' && !tab.groupId)) warnings.push(issue('pinned_row_presentation_unsupported', 'Arc pinned rows retain their source role, but Radius currently renders ungrouped pinned tabs as tiles; row appearance and source interleaving with pinned groups require native support.'))
  if (snapshot.groups.some(group => group.tabIndexes.length === 0)) warnings.push(issue('empty_group_presentation_unsupported', 'Empty source folders are retained in the plan, but native tab groups cannot represent empty folders.', 'tabGroups'))
  return snapshot
}

/** Pure reader: accepts caller-supplied JSON text or parsed objects; never opens a profile. */
export function parseArcPresentation(input: unknown): ArcPresentationResult {
  const warnings: ProfileExtractorWarning[] = []
  const result: ArcPresentationResult = { status: 'complete', spaces: [], favorites: [], warnings }
  const fail = (message: string): ArcPresentationResult => { warnings.push(issue('unreadable_sidebar', message)); result.status = 'failed'; return result }
  let raw = input
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { return fail('Arc sidebar is not valid JSON.') } }
  const containers = obj(obj(raw)?.sidebar)?.containers
  if (!Array.isArray(containers)) return fail('Expected Arc sidebar.containers; legacy or foreign formats require a separate reader.')
  const box = mainContainer(containers)
  if (!box) return fail('Arc sidebar has no supported main/global container (littleBrowser containers are not imported).')
  if (!Array.isArray(box.items) || !Array.isArray(box.spaces)) return fail('Arc main container must contain items and spaces arrays.')
  const index = new ItemIndex(box.items, warnings)
  const spacePlans: { space: ArcPresentationSpace; roots: { id: string; role: Role }[] }[] = []
  const identities = new Set<string>()
  for (const [sourceOrder, value] of box.spaces.entries()) {
    if (isRecordKey(box.spaces, sourceOrder)) continue
    const source = obj(value), id = nonempty(source?.id)
    if (!source || !id) { warnings.push(issue('invalid_space', 'An Arc space has no usable source identity.', 'profiles')); continue }
    const local: ProfileExtractorWarning[] = []
    const descriptor = own(source, 'profile') ? source.profile : obj(source.customInfo)?.profile
    const owner = descriptor === undefined ? 'Default' : profileDirectory(descriptor) ?? null
    if (!owner) local.push(issue('unresolved_space_owner', `Space ${id} has an unsupported or unsafe explicit owner; no account was substituted.`, 'profiles'))
    const key = identity(owner ?? 'unresolved', id)
    if (identities.has(key)) { warnings.push(issue('duplicate_space_identity', `Repeated space ${id} for owner ${owner ?? '?'} was not duplicated.`, 'profiles')); continue }
    identities.add(key)
    const roots = rootsOf(source, local)
    const space: ArcPresentationSpace = { id, name: nonempty(source.title) ?? nonempty(source.name) ?? `Space ${sourceOrder + 1}`,
      profileDirectoryName: owner, sourceOrder, snapshot: emptySnapshot(), presentation: appearance(source, owner, local), warnings: local }
    spacePlans.push({ space, roots }); result.spaces.push(space)
    for (const root of roots) index.claim(root.id, owner ?? `unresolved:${sourceOrder}`, root.role)
  }
  const favoriteRoots = new Map<string, { id: string; role: Role }[]>()
  for (const [descriptor, value] of pairs(box.topAppsContainerIDs, 'topAppsContainerIDs', warnings)) {
    const owner = profileDirectory(descriptor), id = nonempty(value)
    if (!owner || !id) { warnings.push(issue('unresolved_favorites_owner', 'Favorites have an unsupported owner or container; not assigned to another account.', 'profiles')); continue }
    const roots = favoriteRoots.get(owner) ?? []
    if (!roots.some(root => root.id === id)) roots.push({ id, role: 'favorite' })
    favoriteRoots.set(owner, roots); index.claim(id, owner, 'favorite')
  }
  for (const { space, roots } of spacePlans) {
    if (space.profileDirectoryName) space.snapshot = collect(index, roots, space.profileDirectoryName, space.id, space.warnings)
    warnings.push(...space.warnings)
  }
  for (const [profileDirectoryName, roots] of favoriteRoots) {
    const local: ProfileExtractorWarning[] = []
    const snapshot = collect(index, roots, profileDirectoryName, '$favorites', local)
    result.favorites.push({ profileDirectoryName, snapshot, warnings: local }); warnings.push(...local)
  }
  for (const [id, item] of index.items) {
    const data = obj(item.data)
    if (!index.referenced.has(id) && data && (own(data, 'tab') || own(data, 'list') || own(data, 'splitView'))) warnings.push(issue('unassigned_item', `Item ${id} is unreachable from a supported owned container; not imported.`))
  }
  result.status = warnings.length ? 'partial' : 'complete'
  return result
}

/** Exact provenance selection. The caller still verifies that the source profile exists. */
export function selectArcPresentationSnapshot(result: ArcPresentationResult, selection: {
  spaceId: string
  profileDirectoryName: string
  includeFavorites?: boolean
  tabs?: boolean
  tabGroups?: boolean
}): ArcPresentationSelection {
  const matches = result.spaces.filter(space => space.id === selection.spaceId && space.profileDirectoryName === selection.profileDirectoryName)
  if (matches.length !== 1) return { status: 'failed', snapshot: null, warnings: [...result.warnings,
    issue('space_selection_failed', 'Requested Arc space and owner did not match exactly one source space.', 'profiles')] }
  const space = matches[0]!, warnings = [...result.warnings]
  if (selection.tabs === false) return { status: warnings.length ? 'partial' : 'complete', snapshot: emptySnapshot(), presentation: space.presentation, warnings }
  const sources = [...(selection.includeFavorites ? result.favorites.filter(f => f.profileDirectoryName === selection.profileDirectoryName).map(f => f.snapshot) : []), space.snapshot]
  const snapshot = emptySnapshot()
  for (const source of sources) {
    const offset = snapshot.tabs.length
    snapshot.tabs.push(...source.tabs.map(tab => {
      const copy = { ...tab, ...(tab.metadata ? { metadata: structuredClone(tab.metadata) } : {}) }
      if (selection.tabGroups === false) delete copy.groupId
      return copy
    }))
    if (selection.tabGroups !== false) snapshot.groups.push(...source.groups.map(group => ({ ...group, tabIndexes: group.tabIndexes.map(i => i + offset), ...(group.metadata ? { metadata: structuredClone(group.metadata) } : {}) })))
    snapshot.splits!.push(...(source.splits ?? []).map(split => ({ ...split, tabIndexes: split.tabIndexes.map(i => i + offset),
      ...(split.sizes ? { sizes: [...split.sizes] } : {}), ...(typeof split.activeTabIndex === 'number' ? { activeTabIndex: split.activeTabIndex + offset } : {}) })))
  }
  return { status: warnings.length ? 'partial' : 'complete', snapshot, presentation: space.presentation, warnings }
}
