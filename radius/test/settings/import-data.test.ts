import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SettingsImportFlow,
  ImportAccessRequiredError,
  type ImportFlowDependencies,
  type ImportJob,
} from '../../src/main/features/settings/import-data/flow'
import {
  importSources,
  SETTINGS_IMPORT_BROWSERS,
  type SettingsImportAction,
  type SettingsImportKind,
} from '../../src/shared/settings/import-data'
import {
  parseCSV,
  parsePasswordFile,
  parsePasswordFileWithWarnings,
  parseBookmarkFile,
  parseHistoryFile,
  bookmarksHTML,
} from '../../src/main/features/settings/import-data/file-parsers'
import { normalizeSettingsSection } from '../../src/shared/settings/registry'
import { arrangeSettingsImports } from '../../src/main/features/settings/import-data/presentation'
import type { NativeSettingsPaneSnapshot, SettingsSectionId } from '../../src/shared/settings/types'
function setup(overrides: Partial<ImportFlowDependencies> = {}) {
  const calls: ImportJob[] = []
  const trashed: string[] = []
  const flow = new SettingsImportFlow({
    discover: async (_kind, source) =>
      ['p1', 'p2'].map((id) => ({
        id,
        name: id,
        source,
        profilePath: `/test/${id}`,
      })),
    import: async (job) => {
      calls.push(job)
      return { label: job.candidate?.name ?? 'File', count: 4, warnings: [] }
    },
    chooseFile: async () => '/test/Export.csv',
    trash: async (path) => {
      trashed.push(path)
    },
    openSafari: async () => {},
    exportBookmarks: async () => true,
    destinations: () => [
      { id: 'personal', name: 'Personal' },
      { id: 'work', name: 'Work' },
    ],
    refresh: () => {},
    ...overrides,
  })
  return { flow, calls, trashed }
}
const action = (
  operation: SettingsImportAction['operation'],
  rest: Partial<SettingsImportAction> = {},
): SettingsImportAction => ({ type: 'import-data', operation, ...rest })

test('leaving slow discovery cancels it; late results cannot replace a newer source', async () => {
  let rejectOld!: (error: Error) => void
  let finishNew!: () => void
  const oldScan = new Promise<never>((_resolve, reject) => { rejectOld = reject })
  const newScan = new Promise<void>((resolve) => { finishNew = resolve })
  const { flow, calls } = setup({
    discover: async (_kind, source) => {
      if (source === 'arc') return oldScan
      await newScan
      return [{ id: 'dia', name: 'Dia', source, profilePath: '/test/dia' }]
    },
  })
  const old = flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  let rows = flow.snapshot().rows!
  assert.equal(rows.find((row) => row.id === 'import-discovering')?.statusAccessory, 'loading')
  assert.ok(!rows.some((row) => row.id === 'import-back'))
  assert.ok(!rows.some((row) => row.id === 'import-start' || row.id === 'import-tabs-open'))
  flow.leave()
  assert.equal(flow.busy, false)
  const current = flow.handle(action('source', { kind: 'tabs', source: 'dia' }))
  rejectOld(new Error('Old scan failed'))
  await old
  assert.equal(flow.busy, true, 'Old completion cannot stop the current spinner')
  assert.equal(flow.error, undefined)
  finishNew()
  await current
  rows = flow.snapshot().rows!
  assert.ok(!rows.some((row) => row.id === 'import-discovering'))
  assert.equal(rows.find((row) => row.id === 'import-start')?.buttonEnabled, true)
  assert.deepEqual(flow.candidates.map((candidate) => candidate.id), ['dia'])
  assert.equal(calls.length, 0)
})

test('a source pick presents its own discovery before its action yields, never the previous review', async () => {
  let finish!: () => void
  const scan = new Promise<void>((resolve) => { finish = resolve })
  const { flow } = setup({
    discover: async (_kind, source) => {
      if (source === 'dia') await scan
      return [{ id: source, name: source, source, profilePath: `/test/${source}` }]
    },
  })
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  assert.ok(flow.snapshot().rows!.some((row) => row.id === 'import-select-arc'))
  // Native Settings opens the pane from the reply to this call, with no snapshot in between.
  const pick = flow.handle(action('source', { kind: 'tabs', source: 'dia' }))
  const opening = flow.snapshot()
  assert.equal(opening.introDescription, 'From Dia')
  assert.deepEqual(opening.rows!.map((row) => row.id), ['import-discovering'])
  finish()
  await pick
  assert.ok(flow.snapshot().rows!.some((row) => row.id === 'import-select-dia'))
})

test('failed and empty discovery recover without displaying import controls', async () => {
  let attempts = 0
  const { flow } = setup({ discover: async () => {
    if (attempts++ === 0) throw new Error('Reader unavailable')
    return []
  } })
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  let rows = flow.snapshot().rows!
  assert.equal(flow.busy, false)
  assert.ok(rows.some((row) => row.id === 'import-discovery-retry'))
  assert.ok(!rows.some((row) => row.id === 'import-start'))
  await flow.handle(rows.find((row) => row.id === 'import-discovery-retry')!.actionPayload as SettingsImportAction)
  rows = flow.snapshot().rows!
  assert.ok(rows.some((row) => row.id === 'import-empty'))
  assert.ok(!rows.some((row) => row.id === 'import-start' || row.id === 'import-discovering'))
})

test('Start cannot bypass a required folder grant or a failed discovery', async () => {
  const candidate = { id: 'blocked', name: 'Work', source: 'chrome' as const, profilePath: '/synthetic/Work' }
  const denied = setup({ discover: async () => { throw new ImportAccessRequiredError([candidate]) } })
  await denied.flow.handle(action('source', { kind: 'tabs', source: 'chrome' }))
  denied.flow.selected.add(candidate.id)
  await denied.flow.handle(action('start'))
  assert.equal(denied.calls.length, 0)
  assert.equal(denied.flow.stage, 'review')

  const failed = setup({ discover: async () => { throw new Error('Source unavailable') } })
  await failed.flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  const error = failed.flow.error
  await failed.flow.handle(action('start'))
  assert.equal(failed.calls.length, 0)
  assert.equal(failed.flow.error, error)
})

test('Space review displays isolation and unknown counts without reading secrets or importing', async () => {
  const { flow, calls } = setup()
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  const rows = flow.snapshot().rows!
  assert.equal(rows.find(row => row.id === 'import-space-isolation')?.label, '2 source Profiles')
  assert.match(rows.find(row => row.id === 'import-select-p1')!.description!, /Preview unavailable/)
  assert.match(rows.find(row => row.id === 'import-space-preview-note')!.label!, /unavailable.*does not mean/i)
  assert.equal(calls.length, 0)
})

test('running imports report progress and finished rows replace their spinner with a check', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => { finish = resolve })
  const { flow } = setup({ import: async (job) => {
    await pending
    return { label: job.candidate.name, count: 3, warnings: [] }
  } })
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  const importing = flow.handle(action('start'))
  assert.equal(flow.snapshot().rows!.find((row) => row.id === 'import-result-p1')?.statusAccessory, 'loading')
  assert.equal(flow.snapshot().rows!.find((row) => row.id === 'import-progress')?.label, '0 of 2 finished')
  finish()
  await importing
  const rows = flow.snapshot().rows!
  assert.ok(!rows.some((row) => row.id === 'import-progress'))
  assert.equal(rows.filter((row) => row.statusAccessory === 'success').length, 2)
  assert.ok(!rows.some((row) => row.statusAccessory === 'loading'))
})

test('import entries are scoped to their Settings section and preserve every source', () => {
  const { flow } = setup()
  const panes = Object.fromEntries(['general', 'spaces', 'profiles', 'extensions', 'passwords', 'autofill'].map((id) => [id, { id, rows: [] }])) as Record<SettingsSectionId, NativeSettingsPaneSnapshot>
  arrangeSettingsImports(panes, flow)
  assert.ok(panes.general.rows!.some(row => row.id === 'import-passwords'))
  for (const [kind, rows] of [
    ['tabs', panes.spaces.listRows],
    ['extensions', panes.extensions.rows],
    ['passwords', panes.general.rows],
    ['autofill', panes.autofill.rows],
    ...(['bookmarks', 'history'] as const).map((kind) => [kind, panes.profiles.rows] as const),
  ] as const) {
    const menu = rows!.find((row) => row.id === `import-${kind}`)!.menuOptions!
    assert.deepEqual(menu.slice(1).map((option) => (option.actionPayload as SettingsImportAction).source), importSources(kind))
    assert.ok(menu[0].selected && menu[0].disabled)
  }
  assert.deepEqual(panes.profiles.listRows![0].actionPayload, { type: 'import-chrome-profile' })
  assert.ok(panes.profiles.rows!.some((row) => row.id === 'import-bookmark-export'))
})

test('profile entry selects its destination and each flow highlights its owning section', async () => {
  const { flow, calls } = setup()
  for (const [kind, source, parent] of [
    ['tabs', 'arc', 'spaces'], ['extensions', 'chrome', 'extensions'], ['passwords', 'chrome', 'general'],
  ] as const) {
    await flow.handle(action('source', { kind, source, profileId: 'work' }))
    assert.equal(flow.snapshot().parentPaneId, parent)
    assert.equal(flow.destination, 'work')
  }
  assert.equal(calls.length, 0)
  await flow.handle(action('start'))
  assert.ok(calls.every((job) => job.destination === 'work'))
  await flow.handle(action('back'))
  assert.equal(flow.entryRows('passwords', 'Passwords').length, 2, 'Last import remains next to its entry')
  await flow.handle(action('open', { kind: 'bookmarks', id: 'export', profileId: 'personal' }))
  assert.equal(flow.destination, 'personal')
  assert.equal(flow.stage, 'export')
  assert.equal(flow.entryRows('bookmarks', 'Bookmarks').length, 1, 'Export must not relabel the last password import')
  await flow.handle(action('open', { kind: 'passwords', id: 'results' }))
  assert.equal(flow.kind, 'passwords')
  assert.equal(flow.destination, 'work')
})
test('every Settings source route opens; source selection never imports', async () => {
  assert.equal(normalizeSettingsSection('bring-in'), 'imports')
  const { flow, calls } = setup()
  for (const kind of [
    'browser',
    'tabs',
    'passwords',
    'autofill',
    'firefox',
    'bookmarks',
    'history',
    'extensions',
  ] as SettingsImportKind[])
    for (const source of importSources(kind)) {
      await flow.handle(action('source', { kind, source }))
      assert.ok(['review', 'file'].includes(flow.stage), `${kind}/${source}`)
      assert.equal(flow.kind, kind)
      assert.equal(flow.source, source)
    }
  assert.equal(calls.length, 0)
  assert.deepEqual(importSources('tabs'), SETTINGS_IMPORT_BROWSERS)
  assert.ok(importSources('passwords').includes('all'))
  assert.ok(!(importSources('autofill') as string[]).includes('contacts'))
})
test('only checked profiles go into the chosen destination after Start', async () => {
  const { flow, calls } = setup()
  await flow.handle(action('source', { kind: 'passwords', source: 'all' }))
  await flow.handle(action('select', { id: 'p1' }))
  await flow.handle(action('destination', { id: 'work' }))
  assert.equal(calls.length, 0)
  assert.equal(
    flow.snapshot().rows!.find((r) => r.id === 'import-select-p1')?.selected,
    false,
  )
  await flow.handle(action('start'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].candidate?.id, 'p2')
  assert.equal(calls[0].destination, 'work')
})
test('all-unchecked prevents import and leaves rows available', async () => {
  const { flow, calls } = setup()
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  for (const id of ['p1', 'p2']) await flow.handle(action('select', { id }))
  assert.equal(
    flow.snapshot().rows!.find((r) => r.id === 'import-start')!.buttonEnabled,
    false,
  )
  await flow.handle(action('start'))
  assert.equal(calls.length, 0)
  await flow.handle(action('select', { id: 'p1' }))
  await flow.handle(action('start'))
  assert.equal(calls.length, 1)
})
test('retry executes unfinished jobs only, preserving the original destination', async () => {
  const calls: ImportJob[] = []
  let attempts = 0
  const { flow } = setup({
    import: async (job) => {
      calls.push(job)
      return {
        label: 'Import',
        count: 4,
        warnings: job.id === 'p2' && attempts++ === 0 ? ['Blocked'] : [],
      }
    },
  })
  await flow.handle(action('source', { kind: 'passwords', source: 'all' }))
  await flow.handle(action('start'))
  assert.deepEqual(
    flow.tasks.map((t) => t.status),
    ['done', 'failed'],
  )
  await flow.handle(action('destination', { id: 'work' }))
  await flow.handle(action('retry'))
  assert.deepEqual(
    calls.map((j) => j.id),
    ['p1', 'p2', 'p2'],
  )
  assert.ok(calls.every((j) => j.destination === 'personal'))
})
test('a single failed import offers retry beside its reason and clears stale errors during retry', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => { finish = resolve })
  let attempts = 0
  const { flow } = setup({ import: async (job) => {
    if (attempts++ === 0) throw new Error('Synthetic failure')
    await pending
    return { label: job.candidate.name, count: 4, warnings: [] }
  } })
  await flow.handle(action('source', { kind: 'tabs', source: 'dia' }))
  await flow.handle(action('select', { id: 'p2' }))
  await flow.handle(action('start'))
  const pane = flow.snapshot()
  const row = pane.rows!.find(row => row.id === 'import-result-p1')!
  assert.equal(row.description, 'Couldn’t finish this import.')
  assert.equal(row.value, undefined)
  assert.equal(row.buttonLabel, 'Try Again')
  assert.equal(pane.rows!.filter(row => row.buttonLabel).length, 1)
  const retry = flow.handle(row.actionPayload as SettingsImportAction)
  const running = flow.snapshot().rows!.find(row => row.id === 'import-result-p1')!
  assert.equal(running.statusAccessory, 'loading')
  assert.equal(running.description, undefined)
  finish()
  await retry
  assert.equal(flow.tasks[0].status, 'done')
  assert.equal(flow.snapshot().rows!.find(row => row.id === 'import-done')?.buttonLabel, 'Done')
})
test('cancelling the file picker cannot import or trash anything', async () => {
  const { flow, calls, trashed } = setup({ chooseFile: async () => undefined })
  await flow.handle(
    action('source', { kind: 'passwords', source: 'password-file' }),
  )
  await flow.handle(action('start'))
  await flow.handle(action('trash'))
  assert.equal(calls.length, 0)
  assert.equal(trashed.length, 0)
})
test('cleanup requires a successful sensitive export and a separate click', async () => {
  const { flow, trashed } = setup()
  await flow.handle(
    action('source', { kind: 'passwords', source: 'password-file' }),
  )
  await flow.handle(action('trash'))
  assert.equal(trashed.length, 0)
  await flow.handle(action('start'))
  await flow.handle(action('trash'))
  assert.deepEqual(trashed, ['/test/Export.csv'])
  assert.equal(flow.file, undefined)
})
test('Stop retains in-flight success and leaves queued work for retry', async () => {
  let release = () => {}
  let entered = () => {}
  const ready = new Promise<void>((r) => (entered = r))
  const wait = new Promise<void>((r) => (release = r))
  const { flow } = setup({
    import: async () => {
      entered()
      await wait
      return { label: 'Imported', count: 2, warnings: [] }
    },
  })
  await flow.handle(action('source', { kind: 'passwords', source: 'chrome' }))
  const run = flow.handle(action('start'))
  await ready
  await flow.handle(action('stop'))
  release()
  await run
  assert.deepEqual(
    flow.tasks.map((t) => t.status),
    ['done', 'queued'],
  )
})
test('CSV preserves quotes, BOM and multiline secrets; malformed exports fail', () => {
  assert.deepEqual(parseCSV('a,b\r\n"one,two","a""b"\r\n'), [
    ['a', 'b'],
    ['one,two', 'a"b'],
  ])
  assert.equal(
    parsePasswordFile(
      '\uFEFFurl,username,password\nhttps://example.com,user,"a,b\nline"',
    )[0].password,
    'a,b\nline',
  )
  // Safari Passwords.csv exports include passkey rows (blank password) and
  // app/Wi-Fi rows (blank or non-web URL). Skip unimportable rows when valid
  // web passwords exist, reporting skipped count and warning so partial
  // exports are not offered for cleanup; still reject exports with zero valid rows.
  const mixed = parsePasswordFileWithWarnings(
    'Title,URL,Username,Password,Notes,OTPAuth\n'
    + 'Example,https://example.com,alice,secret123,,\n'
    + 'Passkey Only,https://passkey.example,bob,,,\n'
    + 'Home Wi-Fi,,wifi-user,wifi-pass,,\n',
  )
  assert.deepEqual(mixed, {
    entries: [{ origin: 'https://example.com', username: 'alice', password: 'secret123' }],
    skipped: 2,
    warnings: ['2 password rows had no web URL or password and were skipped.'],
  })
  assert.throws(
    () => parsePasswordFile('URL,Username,Password\n,user,pass\nhttps://example.com,user,\n'),
    /invalid URL or no password/,
  )
  assert.throws(() => parsePasswordFile('name,value\na,b'))
  assert.throws(() => parseCSV('a,"unfinished'))
})
test('bookmark folders and entities round-trip; unsafe URLs are excluded', () => {
  const nodes = parseBookmarkFile(
    '<DL><p><DT><H3>A &amp; B</H3><DL><p><DT><A HREF="https://example.com/?a=1&amp;b=2">Example</A><DT><A HREF="javascript:alert(1)">No</A></DL></DL>',
  )
  assert.equal(nodes[0].title, 'A & B')
  assert.equal(nodes[0].children?.length, 1)
  assert.equal(nodes[0].children![0].url, 'https://example.com/?a=1&b=2')
  assert.deepEqual(parseBookmarkFile(bookmarksHTML(nodes)), nodes)
})
test('history reads Safari microseconds and CSV dates', () => {
  assert.equal(
    parseHistoryFile(
      '{"Browser History":[{"url":"https://example.com","time_usec":1700000000000000}]}',
      'json',
    )[0].visitTime,
    1700000000000,
  )
  assert.equal(
    parseHistoryFile(
      'url,time\nhttps://example.com,2026-11-13T00:00:00Z',
      'csv',
    )[0].visitTime,
    Date.parse('2026-11-13T00:00:00Z'),
  )
  assert.throws(() => parseHistoryFile('{}', 'json'))
})

test('cards and addresses require Start before credentials or writes', async () => {
  const { flow, calls } = setup()
  for (const source of ['chrome', 'all'] as const) {
    await flow.handle(action('source', { kind: 'autofill', source }))
    assert.equal(calls.length, 0)
    assert.ok(flow.snapshot().rows!.some(row => row.id === 'import-start'))
  }
  await flow.handle(action('start'))
  assert.equal(calls.length, 2)
})
test('export asks for a profile before opening the save panel', async () => {
  const destinations: string[] = []
  const { flow } = setup({
    exportBookmarks: async (id) => {
      destinations.push(id)
      return true
    },
  })
  await flow.handle(action('open', { id: 'export' }))
  assert.equal(flow.stage, 'export')
  assert.equal(destinations.length, 0)
  await flow.handle(action('destination', { id: 'work' }))
  await flow.handle(action('export-bookmarks'))
  assert.deepEqual(destinations, ['work'])
})
test('non-retryable partial imports keep warnings and do not offer a futile retry or cleanup', async () => {
  const { flow, calls } = setup({
    import: async (job) => {
      calls.push(job)
      return {
        label: 'Import',
        count: 2,
        warnings: ['Unavailable store'],
        retryable: false,
      }
    },
  })
  await flow.handle(
    action('source', { kind: 'passwords', source: 'password-file' }),
  )
  await flow.handle(action('start'))
  assert.equal(flow.tasks[0].status, 'partial')
  assert.ok(
    !flow
      .snapshot()
      .rows!.some((row) => ['import-retry', 'import-cleanup'].includes(row.id)),
  )
  await flow.handle(action('retry'))
  assert.equal(calls.length, 1)
})

test('Chrome folder access requires its own action and resumes public discovery', async () => {
  let granted = false
  let requests = 0
  const { flow, calls } = setup({
    discover: async () => {
      if (!granted) throw new ImportAccessRequiredError([])
      return [
        {
          id: 'chrome',
          source: 'chrome',
          profilePath: '/fixture/Chrome',
          name: 'Personal',
        },
      ]
    },
    requestAccess: async () => {
      requests++
      granted = true
      return true
    },
  })
  await flow.handle(action('source', { kind: 'passwords', source: 'chrome' }))
  assert.equal(requests, 0)
  assert.ok(flow.snapshot().rows!.some((row) => row.id === 'import-access'))
  assert.ok(!flow.snapshot().rows!.some((row) => row.id === 'import-empty'))
  await flow.handle(action('access'))
  assert.equal(requests, 1)
  assert.equal(flow.candidates.length, 1)
  assert.equal(calls.length, 0)
})

test('the results page is on screen, with its first spinner, before the first job starts', async () => {
  const events: string[] = []
  let shown!: () => void
  const presented = new Promise<void>((resolve) => { shown = resolve })
  const { flow } = setup({
    present: async () => {
      events.push(`present:${flow.snapshot().rows!.find((row) => row.id === 'import-result-p1')?.statusAccessory}`)
      await presented
    },
    import: async (job) => { events.push(`import:${job.candidate.id}`); return { label: job.candidate.name, count: 1, warnings: [] } },
  })
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  const importing = flow.handle(action('start'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, ['present:loading'], 'no job runs until the page is shown')
  shown()
  await importing
  assert.deepEqual(events, ['present:loading', 'import:p1', 'import:p2'], 'presented once, not per job')
})

test('a Settings refresh that fails never holds an import back', async () => {
  let imports = 0
  const { flow } = setup({
    present: async () => { throw new Error('native bridge unavailable') },
    import: async (job) => { imports++; return { label: job.candidate.name, count: 1, warnings: [] } },
  })
  await flow.handle(action('source', { kind: 'tabs', source: 'arc' }))
  await flow.handle(action('start'))
  assert.equal(imports, 2)
})
