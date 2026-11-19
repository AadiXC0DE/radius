import assert from 'node:assert/strict'
import test from 'node:test'
import { parseArcPresentation, selectArcPresentationSnapshot } from '../src/arc-presentation.ts'

type Json = Record<string, unknown>
const owner = (name: string): Json => name === 'Default' ? { default: {} } : { custom: { _0: { directoryBasename: name } } }
const tab = (id: string, extra: Json = {}): Json => ({ id, data: { tab: { savedURL: 'https://same.test/', savedTitle: `Page ${id}` } }, ...extra })
const root = (id: string, childrenIds: string[]): Json => ({ id, childrenIds, data: { list: {} } })
const folder = (id: string, childrenIds: string[], title = 'Repeated'): Json => ({ ...root(id, childrenIds), title })
const split = (id: string, childrenIds: string[], extra: Json = {}): Json => ({ id, childrenIds, data: { splitView: extra } })
const space = (id = 's', profile = 'Default', extra: Json = {}): Json => ({ id, title: 'Same space name', profile: owner(profile), newContainerIDs: [{ pinned: {} }, 'p', { unpinned: {} }, 'u'], ...extra })
const fixture = (items: Json[] = [], spaces: Json[] = [space()], extra: Json = {}): Json => ({ sidebar: { containers: [{ global: {} }, { items, spaces, ...extra }] } })
const basic = (items: Json[] = []): Json[] => [root('p', []), root('u', []), ...items]
const codes = (result: { warnings: { code: string }[] }): string[] => result.warnings.map(w => w.code)

test('Arc presentation: distinct equal-URL identities, custom/page titles, source sections, favorite ownership', () => {
  const input = fixture([root('p', ['pin']), root('u', ['a', 'b']), root('fav', ['favorite']), root('other-fav', ['other']),
    tab('pin', { title: 'My custom title' }), tab('a'), tab('b'), tab('favorite'), tab('other')], [space()],
  { topAppsContainerIDs: [owner('Default'), 'fav', owner('Profile 2'), 'other-fav'] })
  const parsed = parseArcPresentation(JSON.stringify(input))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['pin', 'a', 'b'])
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceRole), ['pinned', 'tab', 'tab'])
  assert.equal(parsed.spaces[0]!.snapshot.tabs[0]!.title, 'Page pin')
  assert.equal(parsed.spaces[0]!.snapshot.tabs[0]!.customTitle, 'My custom title')
  assert.equal(parsed.spaces[0]!.snapshot.activeTabIndex, null)
  assert.ok(codes(parsed).includes('arc_pinned_row_presentation_unsupported'))
  const selected = selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default', includeFavorites: true })
  assert.deepEqual(selected.snapshot!.tabs.map(t => t.sourceId), ['favorite', 'pin', 'a', 'b'])
  assert.deepEqual(selected.snapshot!.tabs.map(t => t.sourceRole), ['favorite', 'pinned', 'tab', 'tab'])
  assert.equal(selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Profile 2' }).status, 'failed')
  assert.equal(selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default' }).snapshot!.tabs.length, 3)
})

test('Arc presentation: empty spaces, repeated names, explicit owner, cross-owner equal space IDs and order', () => {
  const parsed = parseArcPresentation(fixture([], [space('same', 'Profile 2', { newContainerIDs: [] }), space('same', 'Default', { newContainerIDs: [] }), space('last', 'Profile 2', { newContainerIDs: [] })]))
  assert.equal(parsed.status, 'complete')
  assert.deepEqual(parsed.spaces.map(s => [s.id, s.profileDirectoryName, s.sourceOrder]), [['same', 'Profile 2', 0], ['same', 'Default', 1], ['last', 'Profile 2', 2]])
  assert.ok(parsed.spaces.every(s => s.snapshot.tabs.length === 0))
  assert.equal(selectArcPresentationSnapshot(parsed, { spaceId: 'same', profileDirectoryName: 'Default' }).snapshot!.tabs.length, 0)
})

test('Arc presentation: unknown explicit owners and unsafe basenames never become Default', () => {
  for (const descriptor of [null, {}, { default: false }, owner('../Other'), owner('a/b'), owner('a\\b'), owner('..'), { default: {}, custom: { _0: { directoryBasename: 'Profile 2' } } }]) {
    const parsed = parseArcPresentation(fixture(basic(), [space('s', 'Default', { profile: descriptor })]))
    assert.equal(parsed.spaces[0]!.profileDirectoryName, null)
    assert.equal(parsed.status, 'partial')
    assert.ok(codes(parsed).includes('arc_unresolved_space_owner'))
    assert.equal(selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default' }).status, 'failed')
  }
})

test('Arc presentation: absent owner follows documented Arc Default convention', () => {
  const source = space(); delete source.profile
  const parsed = parseArcPresentation(fixture(basic(), [source]))
  assert.equal(parsed.spaces[0]!.profileDirectoryName, 'Default')
})

test('Arc presentation: nested folders flatten depth-first into distinct top-level identity groups', () => {
  const parsed = parseArcPresentation(fixture([root('p', ['f1', 'loose', 'f2']), root('u', ['ordinary']), folder('f1', ['a', 'nested', 'd']),
    folder('nested', ['b', 'deeper']), folder('deeper', ['c']), folder('f2', ['e']), ...['a', 'b', 'c', 'd', 'e', 'loose', 'ordinary'].map(id => tab(id))]))
  const snap = parsed.spaces[0]!.snapshot
  assert.deepEqual(snap.tabs.map(t => t.sourceId), ['a', 'b', 'c', 'd', 'loose', 'e', 'ordinary'])
  assert.equal(snap.groups.length, 2)
  assert.notEqual(snap.groups[0]!.id, snap.groups[1]!.id)
  assert.deepEqual(snap.groups.map(g => g.tabIndexes), [[0, 1, 2, 3], [5]])
  assert.deepEqual(snap.groups.map(g => g.name), ['Repeated', 'Repeated'])
  assert.ok(snap.groups.every(g => g.pinned && g.createdAt === 0))
  assert.ok(snap.tabs.filter(t => t.groupId).every(t => !t.pinned))
  assert.equal(snap.tabs[4]!.groupId, undefined)
  assert.equal(snap.tabs[6]!.groupId, undefined)
  assert.deepEqual((snap.tabs[2]!.metadata!.arc as Json).sourceFolderPath, ['f1', 'nested', 'deeper'])
  assert.deepEqual(((snap.groups[0]!.metadata!.arc as Json).flattenedFolders as Json[]).map(f => [f.sourceId, f.name]), [['nested', 'Repeated'], ['deeper', 'Repeated']])
  assert.equal(codes(parsed).filter(c => c === 'arc_folder_flattened').length, 2)
  assert.deepEqual(parseArcPresentation(fixture([root('p', ['f1']), root('u', []), folder('f1', [])])).spaces[0]!.snapshot.groups[0]!.tabIndexes, [])
})

test('Arc presentation: pinned adoption follows listed children, malformed children do not discard valid siblings', () => {
  const parsed = parseArcPresentation(fixture([root('u', []), { ...root('p', ['a']), childrenIds: ['a', 4, 'missing'] }, tab('b', { parentID: 'p' }), tab('a'), tab('c', { parentID: 'p' })]))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['a', 'b', 'c'])
  for (const code of ['arc_parent_reference_recovered', 'arc_invalid_children', 'arc_missing_item']) assert.ok(codes(parsed).includes(code))
})

test('Arc presentation: ordinary unlisted children stay archived, including inside listed splits', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', ['a', 'split']), tab('a'),
    tab('archived', { parentID: 'u' }), split('split', ['b', 'c']), tab('b'), tab('c'), tab('old-pane', { parentID: 'split' })]))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['a', 'b', 'c'])
  assert.deepEqual(parsed.spaces[0]!.snapshot.splits![0]!.tabIndexes, [1, 2])
  assert.ok(!codes(parsed).includes('arc_parent_reference_recovered'))
})

test('Arc presentation: stale ordinary parent does not claim a different account pinned item', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', []), root('p2', ['work']), root('u2', []),
    tab('work', { parentID: 'u' })], [space(), space('work-space', 'Profile 2', { newContainerIDs: [{ pinned: {} }, 'p2', { unpinned: {} }, 'u2'] })]))
  assert.equal(parsed.spaces[0]!.snapshot.tabs.length, 0)
  assert.deepEqual(parsed.spaces[1]!.snapshot.tabs.map(t => t.sourceId), ['work'])
  assert.ok(!codes(parsed).includes('arc_ambiguous_item_owner'))
})

test('Arc presentation: modern roots precede legacy-only roots without repeated identity import', () => {
  const parsed = parseArcPresentation(fixture([root('new', ['a']), root('old', ['b']), root('u', ['c']), tab('a'), tab('b'), tab('c')], [space('s', 'Default', {
    newContainerIDs: [{ pinned: {} }, 'new', { unpinned: {} }, 'u'], containerIDs: ['pinned', 'new', 'pinned', 'old', 'unpinned', 'u'],
  })]))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['a', 'b', 'c'])
})

test('Arc presentation: main global container preferred over littleBrowser; embedded globals supported', () => {
  const main = { items: basic(), spaces: [space()] }
  for (const containers of [[{ littleBrowser: {} }, { items: [], spaces: [space('wrong')] }, { global: {} }, main], [{ global: main }], [{ global: { _0: main } }]]) {
    assert.deepEqual(parseArcPresentation({ sidebar: { containers } }).spaces.map(s => s.id), ['s'])
  }
  assert.equal(parseArcPresentation({ sidebar: { containers: [{ littleBrowser: {} }, main] } }).status, 'failed')
})

test('Arc presentation: split axis, ordered same-URL panes, widths, focus, title and favorite offset', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', ['before', 'split']), root('fav', ['fav-tab']), tab('fav-tab'), tab('before'),
    { ...split('split', ['left', 'right'], { layoutOrientation: 'vertical', itemWidthFactors: ['right', 3, 'left', 1], focusItemID: 'right' }), title: 'Research' }, tab('left'), tab('right')], [space()], { topAppsContainerIDs: [owner('Default'), 'fav'] }))
  const source = parsed.spaces[0]!.snapshot
  assert.deepEqual(source.splits![0]!.tabIndexes, [1, 2])
  assert.deepEqual(source.splits![0]!.sizes, [0.25, 0.75])
  assert.equal(source.splits![0]!.axis, 'vertical')
  assert.equal(source.splits![0]!.activeTabIndex, 2)
  assert.deepEqual((source.tabs[1]!.metadata!.arc as Json).split, { sourceId: 'split', customTitle: 'Research' })
  const mapped = selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default', includeFavorites: true }).snapshot!
  assert.deepEqual(mapped.splits![0]!.tabIndexes, [2, 3])
  assert.equal(mapped.splits![0]!.activeTabIndex, 3)
})

test('Arc presentation: nested and damaged splits preserve tabs without overlapping native memberships', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', ['outer', 'single']), split('outer', ['inner', 'c']), split('inner', ['a', 'b']),
    split('single', ['d']), ...['a', 'b', 'c', 'd'].map(id => tab(id))]))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['a', 'b', 'c', 'd'])
  assert.equal(parsed.spaces[0]!.snapshot.splits!.length, 1)
  assert.deepEqual(parsed.spaces[0]!.snapshot.splits![0]!.tabIndexes, [0, 1])
  assert.equal(codes(parsed).filter(c => c === 'arc_split_flattened').length, 2)
})

test('Arc presentation: incomplete split geometry is diagnosed rather than manufacturing zero-width panes', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', ['split']), split('split', ['a', 'b'], { layoutOrientation: 'diagonal', itemWidthFactors: ['a', 2], focusItemID: 'missing' }), tab('a'), tab('b')]))
  assert.equal(parsed.spaces[0]!.snapshot.splits![0]!.sizes, undefined)
  for (const code of ['arc_split_orientation', 'arc_split_sizes_unavailable', 'arc_split_focus_unavailable']) assert.ok(codes(parsed).includes(code))
})

test('Arc presentation: cross-account shared descendants are quarantined, not copied between accounts', () => {
  const parsed = parseArcPresentation(fixture([root('p', ['shared']), root('u', []), root('p2', ['shared', 'safe']), root('u2', []), tab('shared'), tab('safe')],
    [space(), space('s2', 'Profile 2', { newContainerIDs: [{ pinned: {} }, 'p2', { unpinned: {} }, 'u2'] })]))
  assert.equal(parsed.spaces[0]!.snapshot.tabs.length, 0)
  assert.deepEqual(parsed.spaces[1]!.snapshot.tabs.map(t => t.sourceId), ['safe'])
  assert.ok(codes(parsed).includes('arc_ambiguous_item_owner'))
})

test('Arc presentation: records stored after their own id read cleanly; an id without its record is still reported', () => {
  // Arc's StorableSidebar.json writes items and spaces as [id, record, id, record, …].
  const keyed = (records: Json[]): Json[] => records.flatMap(record => [record.id, record]) as Json[]
  const records = [root('p', ['pin']), root('u', ['a', 'b']), tab('pin'), tab('a'), tab('b')]
  const spaces = [space('first'), space('second', 'Profile 2', { newContainerIDs: [] })]
  const plain = parseArcPresentation(fixture(records, spaces))
  const parsed = parseArcPresentation(fixture(keyed(records), keyed(spaces)))
  assert.deepEqual(codes(parsed), codes(plain), 'The id entries add no warnings')
  assert.ok(!codes(parsed).includes('arc_invalid_item') && !codes(parsed).includes('arc_invalid_space'))
  assert.deepEqual(parsed.spaces.map(s => s.presentation.spaceId), ['first', 'second'])
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['pin', 'a', 'b'])

  const stray = parseArcPresentation(fixture([...keyed(records), 'no-record', 'mismatch', tab('other')], [...keyed(spaces), 'no-space']))
  assert.equal(codes(stray).filter(code => code === 'arc_invalid_item').length, 2)
  assert.equal(codes(stray).filter(code => code === 'arc_invalid_space').length, 1)
})

test('Arc presentation: cycle, duplicate reference, duplicate record, invalid item and orphan diagnostics', () => {
  const parsed = parseArcPresentation(fixture([root('p', []), root('u', ['cycle', 'a', 'a']), root('cycle', ['cycle']), tab('a'), tab('a', { title: 'Last version' }), tab('orphan'), { data: {} }]))
  assert.equal(parsed.spaces[0]!.snapshot.tabs[0]!.customTitle, 'Last version')
  for (const code of ['arc_item_cycle', 'arc_repeated_reference', 'arc_duplicate_item_id', 'arc_invalid_item', 'arc_unassigned_item']) assert.ok(codes(parsed).includes(code))
})

test('Arc presentation: live folders become static one-level groups without discarding descendants', () => {
  const live = { ...folder('live', ['a']), data: { list: { automaticLiveFolderData: { github: {} }, isCollapsed: true } } }
  const parsed = parseArcPresentation(fixture([root('p', ['live']), root('u', []), live, tab('a')]))
  assert.equal(parsed.spaces[0]!.snapshot.tabs.length, 1)
  assert.equal(parsed.spaces[0]!.snapshot.groups[0]!.collapsed, true)
  assert.ok(codes(parsed).includes('arc_live_folder_static'))
})

test('Arc presentation: false tabs and group consent does not backfill favorites or manufacture grouping', () => {
  const parsed = parseArcPresentation(fixture([root('p', ['folder']), root('u', ['plain']), folder('folder', ['a']), tab('a'), tab('plain')]))
  const noTabs = selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default', tabs: false, includeFavorites: true })
  assert.equal(noTabs.snapshot!.tabs.length, 0)
  assert.equal(noTabs.snapshot!.groups.length, 0)
  const noGroups = selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default', tabGroups: false })
  assert.equal(noGroups.snapshot!.tabs.length, 2)
  assert.equal(noGroups.snapshot!.groups.length, 0)
  assert.ok(noGroups.snapshot!.tabs.every(t => !t.groupId && !t.pinned))
  assert.equal(parsed.spaces[0]!.snapshot.groups.length, 1)
})

test('Arc presentation: source/theme objects are not mutated and metadata selection is a defensive copy', () => {
  const input = fixture([root('p', []), root('u', ['a']), tab('a')])
  const saved = structuredClone(input), parsed = parseArcPresentation(input)
  const selected = selectArcPresentationSnapshot(parsed, { spaceId: 's', profileDirectoryName: 'Default' })
  ;(selected.snapshot!.tabs[0]!.metadata!.arc as Json).sourceRole = 'changed'
  assert.equal((parsed.spaces[0]!.snapshot.tabs[0]!.metadata!.arc as Json).sourceRole, 'tab')
  assert.deepEqual(input, saved)
})

test('Arc presentation: emoji v2 precedence, numeric emoji, RGB color clamping, gradient order and theme retention', () => {
  const colors = [{ red: 1.2, green: -0.1, blue: 0.5 }, { red: 0, green: 1, blue: 0 }]
  const theme = { primaryColorPalette: { midTone: colors[1] }, baseColors: colors }
  const parsed = parseArcPresentation(fixture(basic(), [space('s', 'Default', { customInfo: { iconType: { emoji_v2: '🧪', emoji: 0x1f680, icon: 'globe' }, windowTheme: theme } })]))
  assert.deepEqual(parsed.spaces[0]!.presentation, { format: 'arc-presentation-v1', spaceId: 's', profileDirectoryName: 'Default', emoji: '🧪', icon: 'globe', color: '#00FF00', colors: ['#FF0080', '#00FF00'], theme: { baseColors: colors, primaryColorPalette: { midTone: colors[1] } } })
  const scalar = parseArcPresentation(fixture(basic(), [space('s', 'Default', { customInfo: { iconType: { emoji: 0x1f680 } } })]))
  assert.equal(scalar.spaces[0]!.presentation.emoji, '🚀')
})

test('Arc presentation: bounded theme reports truncation, preserves Unicode, does not pollute prototypes', () => {
  const theme: Json = { label: '🧪'.repeat(200), baseColors: Array.from({ length: 20 }, () => ({ red: 1, green: 0, blue: 0 })) }
  Object.defineProperty(theme, '__proto__', { value: { polluted: true }, enumerable: true })
  const parsed = parseArcPresentation(fixture(basic(), [space('s', 'Default', { customInfo: { windowTheme: theme } })]))
  const retained = parsed.spaces[0]!.presentation.theme!
  assert.ok(codes(parsed).includes('arc_theme_bounded'))
  assert.equal(Buffer.byteLength(retained.label as string), 256)
  assert.equal((retained.label as string).includes('�'), false)
  assert.equal((retained.baseColors as unknown[]).length, 4)
  assert.equal(({} as Json).polluted, undefined)
})

test('Arc presentation: theme recursion and nonfinite channels diagnosed safely', () => {
  const cyclic: Json = { red: NaN, green: 0, blue: 0 }; cyclic.loop = cyclic
  const parsed = parseArcPresentation(fixture(basic(), [space('s', 'Default', { customInfo: { windowTheme: cyclic } })]))
  assert.ok(codes(parsed).includes('arc_theme_bounded'))
  assert.ok(codes(parsed).includes('arc_unsupported_theme'))
})

test('Arc presentation: unreadable and unsupported schemas never return empty success', () => {
  for (const input of ['{', 'null', [], {}, { spaces: [] }, { sidebar: { containers: [] } }, { sidebar: { containers: [{ items: {}, spaces: [] }] } }]) {
    const parsed = parseArcPresentation(input)
    assert.equal(parsed.status, 'failed')
    assert.ok(parsed.warnings.length)
  }
})

test('Arc presentation: depth guard diagnoses descendants not reached', () => {
  const folders = Array.from({ length: 70 }, (_, n) => folder(`f${n}`, [n === 69 ? 'a' : `f${n + 1}`]))
  const parsed = parseArcPresentation(fixture([root('p', ['f0']), root('u', []), ...folders, tab('a')]))
  assert.ok(codes(parsed).includes('arc_depth_limit'))
  assert.ok(codes(parsed).includes('arc_unassigned_item'))
})

test('Arc presentation: malformed pairs, missing URLs, unknown item kinds all diagnosed', () => {
  const parsed = parseArcPresentation(fixture([root('p', ['bad', 'future']), root('u', []), { id: 'bad', data: { tab: {} } }, { id: 'future', data: { future: {} }, childrenIds: ['a'] }, tab('a')],
    [space('s', 'Default', { containerIDs: ['future', 'z', 'odd'] })], { topAppsContainerIDs: [{ unknown: {} }, 'x'] }))
  assert.deepEqual(parsed.spaces[0]!.snapshot.tabs.map(t => t.sourceId), ['a'])
  for (const code of ['arc_invalid_pairs', 'arc_unsupported_container', 'arc_missing_tab_url', 'arc_unsupported_item', 'arc_unresolved_favorites_owner']) assert.ok(codes(parsed).includes(code))
})
