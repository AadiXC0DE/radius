import assert from 'node:assert/strict'
import test from 'node:test'
import { nuxAppearancePreview, refreshNuxAppearancePreview } from '../../src/main/features/nux/nux-appearance-preview'
import { defaultSpaceLook } from '../../src/shared/profiles/space-look'
import type { BrowserShellSpace } from '../../src/shared/profiles/spaces'
import type { BrowserShellPersistedTabEntry } from '../../src/shared/tabs/tab-session'
import { readFileSync } from 'node:fs'
import { metadataWithRadiusCoreSurfaceInstance } from '../../src/shared/radius-core-surfaces/surface-metadata'

test('large Space previews retain catalog order across selection and cached theme updates', () => {
  const spaces = Array.from({ length: 100 }, (_, index) => ({ id: `space-${index}`,
    profileId: 'arc', name: `Space ${index}`, color: 'blue', createdAtMs: index }))
  const expected = spaces.map(space => space.id)
  const windows = (space: BrowserShellSpace) => [{ id: space.id, updatedAt: 1, groups: [],
    tabs: Array.from({ length: 100 }, (_, index) => ({ id: `${space.id}-${index}`, url: 'https://example.test' })) }]
  for (const selected of [spaces[0], spaces[16], spaces[99]]) {
    const preview = nuxAppearancePreview(spaces, selected.id, windows)
    assert.deepEqual(preview.spaces.map(space => space.id), expected)
    assert.equal(preview.selectedSpaceID, selected.id)
    assert.equal(preview.spaces.find(space => space.id === selected.id)?.previewItems.length, 100,
      'the selected Space still gets artwork before the total tab budget is exhausted')
    const refreshed = refreshNuxAppearancePreview(preview, spaces, spaces[50].id)!
    assert.deepEqual(refreshed.spaces.map(space => space.id), expected)
    assert.equal(refreshed.selectedSpaceID, spaces[50].id)
  }
})

test('skip-import preview hides native blank-tab metadata only for the owning profile', () => {
  const space = { id: 'default', profileId: 'default', name: 'Default', color: 'blue', createdAtMs: 1 }
  const windows = [{ id: 'host', updatedAt: 1, groups: [], tabs: [{ id: 'blank', url: 'radius://chat/',
    metadata: metadataWithRadiusCoreSurfaceInstance({ radius: { tabExtras: { profileId: 'default' } } }, 'radius://chat/'),
  }] }]
  const before = structuredClone(windows)
  assert.equal(nuxAppearancePreview([space], space.id, () => windows, undefined,
    { hideBlankBootstrapTabs: true }).spaces[0].previewItems.length, 0)
  assert.equal(nuxAppearancePreview([{ ...space, profileId: 'other' }], space.id, () => windows, undefined,
    { hideBlankBootstrapTabs: true }).spaces[0].previewItems.length, 1)
  assert.equal(nuxAppearancePreview([space], space.id, () => windows).spaces[0].previewItems.length, 1)
  assert.deepEqual(windows, before)
})

test('Continue reuses prepared tabs and full themes; later edits keep artwork without reads', () => {
  const spaces = ['Personal', 'Work'].map(name => ({ id: name, profileId: name, name,
    color: 'blue', createdAtMs: 1, look: { ...defaultSpaceLook(), grain: .7, transparency: .4 } }))
  let reads = 0
  const prepared = nuxAppearancePreview(spaces, spaces[0].id, space => {
    reads++
    return [{ id: space.id, updatedAt: 1, groups: [], tabs: [{ id: 'tab', url: 'https://example.test/',
      title: space.name, favicons: ['data:image/png;base64,YWJj'] }] }]
  })
  const current = refreshNuxAppearancePreview(prepared, spaces, spaces[0].id)
  assert.deepEqual(current, prepared, 'selection and customization have identical initial themes and artwork')
  const kept = [{ ...spaces[1], name: 'Renamed', look: { ...spaces[1].look, grain: .1 } }]
  const updated = refreshNuxAppearancePreview(prepared, kept, kept[0].id)
  assert.equal(updated?.spaces.length, 1)
  assert.equal(updated?.spaces[0].name, 'Renamed')
  assert.equal(updated?.spaces[0].look.grain, .1)
  assert.equal(updated?.spaces[0].previewItems, prepared.spaces[1].previewItems)
  assert.equal(reads, 2)
  assert.equal(prepared.spaces[1].look.grain, .7, 'editing does not mutate the prepared snapshot')
  assert.equal(refreshNuxAppearancePreview(prepared, [{ ...spaces[0], id: 'new' }], 'new'), undefined)
})

test('appearance uses committed names, icons, colors and tabs without tutorial fixtures', () => {
  const spaces: BrowserShellSpace[] = [
    { id: 'work', profileId: 'arc', name: 'Design', color: 'blue', icon: '🎨', createdAtMs: 1,
      look: { ...defaultSpaceLook(), colors: [{ hex: '#D98899', x: .3, y: .4 }] } },
    { id: 'home', profileId: 'dia', name: 'Home', color: 'green', icon: 'symbol:house', createdAtMs: 2 },
  ]
  const before = structuredClone(spaces)
  const preview = nuxAppearancePreview(spaces, 'home', space => [{
    id: space.id, updatedAt: 1, activeTabId: 'one',
    tabs: [{ id: 'one', title: `${space.name} notes`, url: 'https://example.test/private?token=secret', pinned: true }],
    groups: [{ id: 'group', name: 'Project', collapsed: false, createdAt: 1, tabIds: ['one'] }],
  }])
  assert.equal(preview.selectedSpaceID, 'home')
  assert.deepEqual(preview.spaces.map(space => space.name), ['Design', 'Home'])
  assert.equal(preview.spaces[0].colorHex, '#D98899')
  assert.equal(preview.spaces[1].icon, 'house')
  assert.equal(preview.spaces[1].previewItems[0].title, 'Home notes')
  assert.deepEqual(preview.spaces[1].folderNames, ['Project'])
  assert.ok(!JSON.stringify(preview).includes('token=secret'))
  assert.deepEqual(spaces, before)
})

test('missing imports never synthesize sample spaces or sites', () => {
  assert.deepEqual(nuxAppearancePreview([], undefined, () => { throw Error('unexpected read') }), { selectedSpaceID: '', spaces: [] })
})

test('skipping import hides only blank onboarding tabs without modifying the session or theme', () => {
  const space = { id: 'default', profileId: 'default', name: 'Default', color: 'blue', createdAtMs: 1,
    look: { ...defaultSpaceLook(), grain: .4 } }
  for (const url of ['radius://chat/', 'radius://newtab', 'about:blank',
    'radius://chat/?radiusColorHex=%237DAFEF&radiusOffTheRecord=0&radiusPresentationSeed=fixture']) {
    const windows = [{ id: 'host', updatedAt: 1, groups: [], tabs: [{ id: 'blank', title: 'chat', url }] }]
    const before = structuredClone(windows)
    const preview = nuxAppearancePreview([space], space.id, () => windows,
      () => assert.fail('Hidden placeholders must not load favicons'), { hideBlankBootstrapTabs: true })
    assert.deepEqual(preview.spaces[0].previewItems, [])
    assert.deepEqual(preview.spaces[0].folderNames, [])
    assert.deepEqual(preview.spaces[0].look, space.look)
    assert.deepEqual(windows, before)
    assert.equal(nuxAppearancePreview([space], space.id, () => windows).spaces[0].previewItems.length, 1,
      'Imported previews retain their actual source tabs')
  }
})

test('no-import preview preserves real chats, pinned/grouped tabs and prior navigation', () => {
  const space = { id: 'default', profileId: 'default', name: 'Default', color: 'blue', createdAtMs: 1 }
  const meaningful: BrowserShellPersistedTabEntry[] = [
    { id: 'web', title: 'Website', url: 'https://example.test/' },
    { id: 'chat', title: 'Conversation', url: 'radius://chat/?conversationId=existing' },
    { id: 'draft', title: 'Draft', url: 'radius://chat/?draft=hello' },
    { id: 'metadata', title: 'Saved chat', url: 'radius://chat/', metadata: { radius: { conversationId: 'saved' } } },
    { id: 'pin', title: 'Pinned', url: 'radius://chat/', pinned: true },
    { id: 'group', title: 'Grouped', url: 'radius://chat/', groupId: 'project' },
    { id: 'history', title: 'History', url: 'radius://chat/', navigationHistory: { activeIndex: 1,
      entries: [{ url: 'https://example.test/' }, { url: 'radius://chat/' }] } },
  ]
  const windows = [{ id: 'host', updatedAt: 1, groups: [], tabs: [
    { id: 'blank', title: 'chat', url: 'radius://chat/' }, ...meaningful,
  ] }]
  const preview = nuxAppearancePreview([space], space.id, () => windows, undefined, { hideBlankBootstrapTabs: true })
  assert.deepEqual(preview.spaces[0].previewItems.map(tab => tab.title), meaningful.map(tab => tab.title))
})

test('main enables placeholder filtering only for the no-import appearance fallback', () => {
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const projection = main.slice(main.indexOf('function nativeNuxWorkspace()'), main.indexOf('function nativeNuxInitialLook()'))
  assert.match(projection, /if \(prepared\) return prepared/)
  assert.match(projection, /hideBlankBootstrapTabs: nativeNuxImportedProfileIds.length === 0/)
})

test('appearance preserves complete per-space looks and uses cached raster favicons without exposing URLs', () => {
  const look = { ...defaultSpaceLook(), grain: .8, colors: [{ hex: '#112233', x: .1, y: .9 }] }
  const spaces = [{ id: 'one', profileId: 'profile', name: 'One', color: 'blue', createdAtMs: 1, look }]
  const jpeg = 'data:image/jpeg;base64,YWJj'
  const cached = 'data:image/png;base64,ZGVm'
  const calls: string[] = []
  const preview = nuxAppearancePreview(spaces, 'one', () => [{ id: 'window', updatedAt: 1, groups: [], tabs: [
    { id: 'a', title: 'A', url: 'https://a.test/private', favicons: [jpeg] },
    { id: 'b', title: 'B', url: 'https://b.test/private', favicons: ['https://b.test/favicon.ico'] },
  ] }], (_space, url) => { calls.push(url); return cached })
  assert.deepEqual(preview.spaces[0].look, look)
  assert.notEqual(preview.spaces[0].look, look)
  assert.deepEqual(calls, ['https://b.test/private'])
  assert.deepEqual(preview.spaces[0].previewItems.map(item => item.faviconDataUrl), [jpeg, cached])
  assert.ok(!JSON.stringify(preview).includes('/private'))
})

test('favicon fallback rejects network URLs, svg and oversized payloads', () => {
  const space = { id: 'one', profileId: 'profile', name: 'One', color: 'blue', createdAtMs: 1 }
  for (const icon of ['https://site.test/favicon.ico', 'data:image/svg+xml;base64,YWJj', 'data:image/png;base64,' + 'A'.repeat(140 * 1024)]) {
    const preview = nuxAppearancePreview([space], 'one', () => [{ id: 'w', updatedAt: 1, groups: [], tabs: [{ id: 't', url: 'https://site.test' }] }], () => icon)
    assert.equal(preview.spaces[0].previewItems[0].faviconDataUrl, undefined)
  }
})
