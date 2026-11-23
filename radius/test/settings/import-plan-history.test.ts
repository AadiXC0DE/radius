import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import {
  buildImportPlan,
  tabsForImport,
} from '../../src/main/features/settings/import-data/plan'
import {
  arcSpaceAppearance,
  diaSpaceLook,
  importColor,
} from '../../src/main/features/settings/import-data/appearance'
import {
  HistoryImportService,
  readHistoryPage,
  type HistorySource,
} from '../../src/main/features/settings/import-data/history'
import { SettingsImportFlow } from '../../src/main/features/settings/import-data/flow'

test('Arc spaces share one profile job and unchecked spaces are excluded', () => {
  const candidates = [
    {
      id: 'one',
      source: 'arc' as const,
      profilePath: '/fixture/Default',
      name: 'One',
    },
    {
      id: 'two',
      source: 'arc' as const,
      profilePath: '/fixture/Default',
      name: 'Two',
    },
    {
      id: 'three',
      source: 'arc' as const,
      profilePath: '/fixture/Work',
      name: 'Three',
    },
    {
      id: 'unchecked',
      source: 'arc' as const,
      profilePath: '/fixture/Default',
      name: 'Excluded',
    },
  ]
  const jobs = buildImportPlan({
    kind: 'tabs',
    candidates,
    selected: new Set(['one', 'two', 'three']),
    destination: '',
    includeOpenTabs: false,
  })
  assert.equal(jobs.length, 2)
  assert.deepEqual(
    jobs[0].spaces?.map((space) => space.id),
    ['one', 'two'],
  )
  assert.deepEqual(
    jobs[1].spaces?.map((space) => space.id),
    ['three'],
  )
})
test('open-tab exclusion reindexes groups, splits and active tab for the native session', () => {
  const snapshot = tabsForImport(
    {
      version: 1,
      activeTabIndex: 2,
      tabs: [
        { url: 'https://open.invalid' },
        { url: 'https://pin.invalid', pinned: true },
        { url: 'https://group.invalid', groupId: 'g' },
        { url: 'https://group2.invalid', groupId: 'g' },
      ],
      groups: [
        {
          id: 'g',
          name: 'Group',
          collapsed: false,
          createdAt: 1,
          tabIndexes: [2, 3],
        },
      ],
      splits: [
        {
          id: 'split',
          axis: 'horizontal',
          tabIndexes: [2, 3],
          activeTabIndex: 3,
        },
      ],
    },
    false,
  )!
  assert.equal(snapshot.tabs.length, 3)
  assert.equal(snapshot.activeTabIndex, 1)
  assert.deepEqual(snapshot.groups[0].tabIndexes, [1, 2])
  assert.deepEqual(snapshot.splits![0].tabIndexes, [1, 2])
  assert.equal(snapshot.splits![0].activeTabIndex, 2)
  assert.equal(snapshot.tabs[1].discarded, true)
})
test('source appearance preserves Arc emoji and RGB colors', () => {
  assert.equal(importColor(0xffaabbcc), '#AABBCC')
  assert.deepEqual(
    arcSpaceAppearance(
      {
        spaces: [
          {
            id: 'work',
            customInfo: { iconType: { emoji_v2: { _0: '💼' } } },
            windowTheme: { primaryColor: { red: 1, green: 0.5, blue: 0 } },
          },
        ],
      },
      'work',
    ),
    { icon: '💼', color: '#FF8000' },
  )
})

test('Dia space themes map to distinct native looks instead of the profile highlight', () => {
  assert.equal(diaSpaceLook('pink')?.colors[0].hex, '#E89BC0')
  assert.equal(diaSpaceLook('green')?.colors[0].hex, '#7BD3A0')
  assert.equal(diaSpaceLook('blue')?.colors[0].hex, '#7DAFEF')
  assert.equal(diaSpaceLook('neutral')?.colors[0].hex, '#54545C')
  assert.equal(diaSpaceLook('#123456')?.colors[0].hex, '#123456')
  assert.equal(diaSpaceLook('unrecognized'), undefined)
})
const source: HistorySource = {
  id: 'fixture',
  source: 'chrome',
  profilePath: '/fixture',
  name: 'Synthetic',
  destination: 'personal',
  enabled: true,
  cursor: 0,
}
test('ongoing history persists checkpoints, retries failed writes, and does not reread disabled sources', async () => {
  let fail = true,
    reads = 0,
    writes = 0
  let saved: HistorySource[] = []
  const service = new HistoryImportService({
    load: () => [{ ...source }],
    save: (items) => {
      saved = structuredClone(items)
    },
    changed: () => {},
    read: async (item) => {
      reads++
      return {
        entries: [{ url: 'https://fixture.invalid', visitTime: 1700000000000 }],
        cursor: item.cursor || 1,
      }
    },
    write: async () => {
      writes++
      if (fail) throw new Error('Retry')
    },
  })
  await service.refresh()
  assert.equal(service.list()[0].cursor, 0)
  assert.ok(service.list()[0].error)
  fail = false
  await service.refresh()
  assert.equal(saved[0].cursor, 1)
  assert.equal(writes, 2)
  service.setEnabled('fixture', false)
  const previous = reads
  await service.refresh()
  assert.equal(reads, previous)
  service.stop()
})
test('disabling a history source while reading prevents the following write', async () => {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const service = new HistoryImportService({
    load: () => [{ ...source }],
    save: () => {},
    changed: () => {},
    read: async () => {
      await wait
      return { entries: [{ url: 'https://fixture.invalid' }], cursor: 1 }
    },
    write: async () => assert.fail('Disabled source wrote history'),
  })
  const running = service.refresh()
  service.setEnabled('fixture', false)
  release()
  await running
  service.stop()
})
test('Firefox history pages filter hidden and non-web visits and retain a stable cursor', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'radius-firefox-fixture-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  execFileSync('/usr/bin/sqlite3', [
    join(path, 'places.sqlite'),
    "CREATE TABLE moz_places(id INTEGER,url TEXT,title TEXT,hidden INTEGER); CREATE TABLE moz_historyvisits(id INTEGER,place_id INTEGER,visit_date INTEGER,visit_type INTEGER); INSERT INTO moz_places VALUES (1,'https://fixture.invalid','Fixture',0),(2,'file:///private','Hidden',0),(3,'https://hidden.invalid','Hidden',1); INSERT INTO moz_historyvisits VALUES (1,1,1700000000000000,2),(2,2,1700000000000000,1),(3,3,1700000000000000,1);",
  ])
  const page = readHistoryPage({
    source: 'firefox',
    profilePath: path,
    cursor: 0,
  })
  assert.equal(page.entries.length, 1)
  assert.equal(page.entries[0].typedCount, 1)
  assert.equal(page.cursor, 3)
  assert.equal(
    readHistoryPage({ source: 'firefox', profilePath: path, cursor: 3 }).entries
      .length,
    0,
  )
})
test('ongoing history is off by default and requires explicit selection at Start', async () => {
  const jobs: any[] = []
  const flow = new SettingsImportFlow({
    discover: async () => [
      {
        id: 'fixture',
        name: 'Fixture',
        profilePath: '/fixture',
        source: 'chrome',
      },
    ],
    import: async (job) => {
      jobs.push(job)
      return { label: 'Fixture', count: 1, warnings: [] }
    },
    chooseFile: async () => undefined,
    trash: async () => {},
    openSafari: async () => {},
    exportBookmarks: async () => false,
    destinations: () => [{ id: 'personal', name: 'Personal' }],
    refresh: () => {},
  })
  await flow.handle({
    type: 'import-data',
    operation: 'source',
    source: 'chrome',
    kind: 'history',
  })
  assert.equal(flow.keepHistoryUpdated, false)
  await flow.handle({
    type: 'import-data',
    operation: 'keep-history',
    enabled: true,
  })
  assert.equal(jobs.length, 0)
  await flow.handle({ type: 'import-data', operation: 'start' })
  assert.equal(jobs[0].keepHistoryUpdated, true)
})

test('profile-only plans deduplicate source profiles without adding a space import', () => {
  const jobs=buildImportPlan({kind:'browser',candidates:[
    {id:'a',name:'Account',source:'arc',profilePath:'/fixture/profile'},
    {id:'b',name:'Account',source:'arc',profilePath:'/fixture/profile'},
  ],selected:new Set(['a','b']),destination:'',includeOpenTabs:true})
  assert.equal(jobs.length,1)
  assert.equal(jobs[0].spaces,undefined)
})

test('ongoing updates and manual imports share one position per source and destination', async () => {
  const shared = new Map<string, number>([['chrome|/fixture|personal', 100]])
  const reads: number[] = []
  let saved: HistorySource[] = []
  const service = new HistoryImportService({
    load: () => [{ ...source, cursor: 40 }],
    save: (items) => { saved = structuredClone(items) },
    changed: () => {},
    read: async (item) => {
      reads.push(item.cursor)
      return { entries: [{ url: 'https://fixture.invalid', visitTime: 1700000000000 }], cursor: Math.min(item.cursor + 50, 200) }
    },
    write: async () => {},
    progress: (item, cursor) => {
      const key = `${item.source}|${item.profilePath}|${item.destination}`
      shared.set(key, Math.max(shared.get(key) ?? 0, cursor))
      return shared.get(key)!
    },
  })
  await service.refresh()
  assert.deepEqual(reads, [100, 150, 200], 'starts after the manual import’s last visit, not its own older position')
  assert.equal(saved[0].cursor, 200)
  assert.equal(shared.get('chrome|/fixture|personal'), 200, 'the next manual import starts after the visits added here')
  shared.set('chrome|/fixture|personal', 0)
  service.rewind({ source: 'chrome', profilePath: '/fixture', destination: 'other' })
  assert.equal(service.list()[0].cursor, 200)
  service.rewind({ source: 'chrome', profilePath: '/fixture', destination: 'personal' })
  assert.equal(saved[0].cursor, 0, 'a source whose visit ids restarted is read from the start again')
  service.stop()
})

test('a manual import and a background update of one source never add the same page twice', async () => {
  const { withHistoryImportTurn } = await import('../../src/main/features/settings/import-data/history-cursors')
  const key = { source: 'chrome', profilePath: '/fixture', destination: 'personal' }
  // The source has visits 1..150 in pages of 50. The engine appends whatever
  // it is given, so every page written is recorded here by its first visit.
  let position = 0
  const written: Array<[string, number]> = []
  const page = (cursor: number) => ({
    entries: cursor < 150 ? [{ url: 'https://fixture.invalid', visitTime: 1700000000000 }] : [],
    cursor: Math.min(cursor + 50, 150),
  })
  const pause = () => new Promise<void>(resolve => setTimeout(resolve, 2))
  const service = new HistoryImportService({
    load: () => [{ ...source, cursor: 0 }],
    save: () => {}, changed: () => {},
    read: async (item) => { await pause(); return page(item.cursor) },
    write: async () => { await pause(); written.push(['background', position]) },
    progress: (_item, cursor) => { position = Math.max(position, cursor); return position },
    turn: (item, run) => withHistoryImportTurn(
      { source: item.source, profilePath: item.profilePath, destination: item.destination }, run),
  })
  // The manual route, as runtime.ts runs it: each page is one turn that starts
  // from the shared position and records the new one before the turn ends.
  const manual = async () => {
    let cursor = 0
    for (;;) {
      const next = await withHistoryImportTurn(key, async () => {
        cursor = Math.max(cursor, position)
        await pause()
        const read = page(cursor)
        if (read.cursor <= cursor) return cursor
        await pause()
        written.push(['manual', cursor])
        position = Math.max(position, read.cursor)
        return read.cursor
      })
      if (next <= cursor) return
      cursor = next
    }
  }
  await Promise.all([service.refresh(), manual(), manual()])
  service.stop()
  assert.deepEqual(written.map(([, start]) => start).sort((a, b) => a - b), [0, 50, 100],
    `each page reaches the destination once, whichever route got there first: ${JSON.stringify(written)}`)
  assert.equal(position, 150)
  // A turn that fails does not hold up the next one, and other sources never wait.
  await assert.rejects(withHistoryImportTurn(key, async () => { throw new Error('read failed') }), /read failed/)
  assert.equal(await withHistoryImportTurn(key, async () => 'next'), 'next')
  const order: string[] = []
  const slow = withHistoryImportTurn(key, async () => { await new Promise<void>(resolve => setTimeout(resolve, 20)); order.push('same source') })
  await withHistoryImportTurn({ ...key, destination: 'work' }, async () => { order.push('other destination') })
  await slow
  assert.deepEqual(order, ['other destination', 'same source'])
})

test('an update that was waiting its turn reads nothing once updates are turned off', async () => {
  const { withHistoryImportTurn } = await import('../../src/main/features/settings/import-data/history-cursors')
  const key = { source: 'chrome', profilePath: '/fixture', destination: 'personal' }
  let reads = 0, positions = 0
  const service = new HistoryImportService({
    load: () => [{ ...source, cursor: 0 }],
    save: () => {}, changed: () => {},
    read: async (item) => { reads++; return { entries: [], cursor: item.cursor } },
    write: async () => {},
    progress: (_item, cursor) => { positions++; return cursor },
    turn: (item, run) => withHistoryImportTurn(
      { source: item.source, profilePath: item.profilePath, destination: item.destination }, run),
  })
  let release = () => {}
  const manual = withHistoryImportTurn(key, () => new Promise<void>(resolve => { release = resolve }))
  const waiting = service.refresh()
  await new Promise<void>(resolve => setTimeout(resolve, 5))
  service.setEnabled(source.id, false)
  release()
  await Promise.all([manual, waiting])
  service.stop()
  assert.equal(reads, 0, 'the source browser’s history is not opened')
  assert.equal(positions, 0)
})
