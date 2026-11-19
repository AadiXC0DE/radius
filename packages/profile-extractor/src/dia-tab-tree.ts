import type { ExtractedTabGroup, ExtractedTabsSnapshot } from './types.js'

/** Read one coherent node graph. No passwords, cookies, or page bodies are queried. */
export const DIA_TAB_TREE_SQL = `
BEGIN;
SELECT 'node' AS record_kind, id, kind, entity_id, parent_id, "order", space_id FROM nodes WHERE deleted_at IS NULL;
SELECT 'tab' AS record_kind, id, node_id, split_view_widths FROM tabs;
SELECT 'group' AS record_kind, id, node_id, title, theme, icon, creation_date FROM tab_groups;
SELECT 'pane' AS record_kind, id, node_id, custom_title, tab_session_id, last_active_date FROM content_panes;
SELECT 'web' AS record_kind, id, content_pane_id, url, title FROM web_contents ORDER BY id;
SELECT 'space' AS record_kind, id, title, theme, theme_intensity FROM spaces ORDER BY creation_date, id;
COMMIT;
`

type Row = Record<string, unknown>
export type DiaImportedSpace = { id: string; name: string; theme?: string; themeIntensity?: number; snapshot: ExtractedTabsSnapshot }
export type DiaImportedTree = { spaces: DiaImportedSpace[]; snapshot: ExtractedTabsSnapshot }
const text = (value: unknown): string => value == null ? '' : String(value)
const number = (value: unknown): number | undefined => value != null && text(value) !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined
const timestamp = (value: unknown): number => {
  const raw = text(value).replace(' ', 'T')
  const parsed = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(raw) ? raw : `${raw}Z`)
  return Number.isFinite(parsed) ? parsed : 0
}
const empty = (): ExtractedTabsSnapshot => ({ version: 1, sourceIsAuthoritative: true, tabs: [], groups: [], activeTabIndex: null })
function importable(url: string): boolean {
  try { return ['http:', 'https:', 'file:'].includes(new URL(url).protocol) } catch { return false }
}
function widths(value: unknown, count: number): number[] | undefined {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed) || parsed.length !== count || !parsed.every(n => typeof n === 'number' && Number.isFinite(n) && n > 0)) return undefined
    const total = parsed.reduce((sum, n) => sum + n, 0)
    return parsed.map(n => n / total)
  } catch { return undefined }
}

/** Source node identities, parent links and integer sibling order are authoritative.
 * URL equality never combines nodes. Shared favorites are projected into each space. */
export function diaTabTreeFromRows(rows: readonly Row[]): DiaImportedTree {
  const ofKind = (kind: string) => rows.filter(row => row.record_kind === kind)
  const nodes = ofKind('node')
  const children = new Map<string, Row[]>()
  for (const node of nodes) {
    const parent = text(node.parent_id)
    const siblings = children.get(parent) ?? []
    siblings.push(node)
    children.set(parent, siblings)
  }
  for (const siblings of children.values()) siblings.sort((a, b) => (number(a.order) ?? 0) - (number(b.order) ?? 0) || (number(a.id) ?? 0) - (number(b.id) ?? 0))
  const byNode = (kind: string) => new Map(ofKind(kind).map(row => [text(row.node_id), row]))
  const tabs = byNode('tab'), groups = byNode('group'), panes = byNode('pane')
  const webByPane = new Map<string, Row>()
  for (const web of ofKind('web')) webByPane.set(text(web.content_pane_id), web)
  const spaceRows = ofKind('space')
  const spaceIds = new Set(spaceRows.map(row => text(row.id)))
  for (const node of nodes) if (['tab', 'group'].includes(text(node.kind)) && text(node.space_id)) spaceIds.add(text(node.space_id))
  if (!spaceIds.size) spaceIds.add('')


  const snapshotFor = (spaceId: string | null): ExtractedTabsSnapshot => {
    const snapshot = empty()
    const visited = new Set<string>()
    let mostRecent = -1
    let unavailablePanes = 0
    const visit = (node: Row, inheritedSpace: string, section: 'favorites' | 'pinned' | 'tabs', group?: ExtractedTabGroup, windowId?: string): void => {
      const id = text(node.id)
      if (visited.has(id)) return
      const ownSpace = text(node.space_id) || inheritedSpace
      const shared = section === 'favorites' || node.kind === 'favorites'
      // Window/container rows may carry an obsolete space id. The source tab or
      // group owns space membership, so always descend through structural roots.
      if (spaceId !== null && !shared && ['tab', 'group'].includes(text(node.kind)) && ownSpace && ownSpace !== spaceId) return
      visited.add(id)
      const kind = text(node.kind)
      const nextSection = kind === 'favorites' ? 'favorites' : kind === 'pinned_container' ? 'pinned' : section
      const nextWindow = kind === 'window' ? text(node.entity_id) : windowId
      let nextGroup = group
      if (kind === 'group') {
        const source = groups.get(id)
        nextGroup = {
          id: `dia-${text(source?.id) || text(node.entity_id) || id}`,
          sourceId: text(source?.id) || text(node.entity_id) || id,
          name: text(source?.title) || 'Untitled group',
          collapsed: false,
          createdAt: timestamp(source?.creation_date),
          orderIndex: snapshot.tabs.length,
          ...(group ? { parentId: group.id } : {}),
          ...(source?.theme ? { color: text(source.theme) } : {}),
          ...(source?.icon ? { icon: text(source.icon) } : {}),
          ...(nextSection !== 'tabs' ? { pinned: true } : {}),
          tabIndexes: [],
        }
        snapshot.groups.push(nextGroup)
      }
      if (kind === 'tab') {
        const tab = tabs.get(id)
        const indexes: number[] = []
        for (const paneNode of children.get(id) ?? []) {
          if (paneNode.kind !== 'content_pane') continue
          const pane = panes.get(text(paneNode.id))
          const web = webByPane.get(text(pane?.id))
          const url = text(web?.url).trim()
          if (!importable(url)) { unavailablePanes++; continue }
          const index = snapshot.tabs.length
          indexes.push(index)
          nextGroup?.tabIndexes.push(index)
          snapshot.tabs.push({
            url, title: text(pane?.custom_title) || text(web?.title) || url,
            sourceId: text(pane?.id) || text(paneNode.entity_id),
            ...(number(pane?.tab_session_id) != null ? { sourceSessionId: number(pane?.tab_session_id) } : {}),
            sourceSection: nextSection,
            ...(nextGroup ? { groupId: nextGroup.id } : nextSection !== 'tabs' ? { pinned: true } : {}),
            ...(nextWindow ? { windowId: nextWindow } : {}),
          })
          const lastActive = timestamp(pane?.last_active_date)
          if (lastActive > mostRecent) { mostRecent = lastActive; snapshot.activeTabIndex = index }
        }
        if (indexes.length > 1) {
          const sizes = widths(tab?.split_view_widths, indexes.length)
          ;(snapshot.splits ??= []).push({ id: text(tab?.id) || text(node.entity_id), axis: 'horizontal', tabIndexes: indexes, ...(sizes ? { sizes } : {}) })
        }
        return
      }
      for (const child of children.get(id) ?? []) visit(child, ownSpace, nextSection, nextGroup, nextWindow)
    }
    const roots = [...children.get('') ?? []].sort((a, b) => {
      const rank = (node: Row) => node.kind === 'favorites' ? 0 : node.kind === 'pinned_container' ? 1 : 2
      return rank(a) - rank(b) || (number(a.order) ?? 0) - (number(b.order) ?? 0)
    })
    for (const root of roots) visit(root, '', 'tabs')
    if (unavailablePanes) snapshot.warnings = [`${unavailablePanes} Dia panes have no transferable webpage.`]
    return snapshot
  }
  return {
    snapshot: snapshotFor(null),
    spaces: [...spaceIds].map(id => {
      const row = spaceRows.find(space => text(space.id) === id)
      return { id, name: text(row?.title), ...(row?.theme ? { theme: text(row.theme) } : {}),
        ...(number(row?.theme_intensity) != null ? { themeIntensity: number(row?.theme_intensity) } : {}), snapshot: snapshotFor(id) }
    }),
  }
}
