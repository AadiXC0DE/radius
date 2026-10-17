import assert from 'node:assert/strict'
import test from 'node:test'

import { createNuxBrowserImportDiscovery } from '../../src/main/features/nux/nux-browser-import-discovery.ts'
import type { DiscoverBrowserImportsResult } from '../../src/shared/profiles/contracts.ts'

function deferred() {
  let resolve!: (result: DiscoverBrowserImportsResult) => void
  const promise = new Promise<DiscoverBrowserImportsResult>((done) => { resolve = done })
  return { promise, resolve }
}

const empty: DiscoverBrowserImportsResult = { profiles: [], warnings: [] }
const denied: DiscoverBrowserImportsResult = {
  profiles: [],
  warnings: ['macos_chrome_data_access_required: Google Chrome is not readable.'],
}

test('NUX starts discovery immediately without waiting and import shares the pending scan', async () => {
  const scan = deferred()
  let calls = 0
  const discovery = createNuxBrowserImportDiscovery(() => { calls++; return scan.promise })

  assert.equal(discovery.prewarm(), undefined)
  assert.equal(calls, 1)
  assert.equal(discovery.hasSnapshot(), false)
  discovery.prewarm()
  const imported = discovery.consume()
  assert.equal(calls, 1)
  scan.resolve(denied)
  assert.equal(await imported, denied)
  assert.equal(discovery.hasSnapshot(), false)
})

for (const [name, result] of [['permission warning', denied], ['empty scan', empty]] as const) {
  test(`NUX reuses a completed ${name} once without making the result sticky`, async () => {
    let calls = 0
    const discovery = createNuxBrowserImportDiscovery(async () => { calls++; return result })
    discovery.prewarm()
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(discovery.hasSnapshot(), true)
    discovery.prewarm()
    assert.equal(await discovery.consume(), result)
    assert.equal(calls, 1)
    assert.equal(discovery.hasSnapshot(), false)

    // A later import, unlike the initial handoff, must check the disk again.
    await discovery.consume()
    assert.equal(calls, 2)
  })
}

test('a failed background scan offers retry without automatically starting another scan at import', async (t) => {
  t.mock.method(console, 'warn', () => {})
  let calls = 0
  const discovery = createNuxBrowserImportDiscovery(async () => {
    calls++
    if (calls === 1) throw new Error('Worker could not start')
    return empty
  })
  discovery.prewarm()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(discovery.hasSnapshot(), true)
  const result = await discovery.consume()
  assert.equal(calls, 1)
  assert.deepEqual(result.profiles, [])
  assert.match(result.warnings[0], /Try Again/)
  assert.equal(await discovery.consume(), empty)
  assert.equal(calls, 2)
})

test('an old NUX scan cannot publish into a replay or clear its pending scan', async () => {
  const oldScan = deferred()
  const newScan = deferred()
  let calls = 0
  const discovery = createNuxBrowserImportDiscovery(() => ++calls === 1 ? oldScan.promise : newScan.promise)
  discovery.prewarm()
  const oldImport = discovery.consume()
  discovery.reset()
  discovery.prewarm()
  oldScan.resolve(denied)
  await oldImport
  assert.equal(discovery.hasSnapshot(), false)
  discovery.prewarm()
  assert.equal(calls, 2)
  const newImport = discovery.consume()
  newScan.resolve(empty)
  assert.equal(await newImport, empty)
  assert.equal(discovery.hasSnapshot(), false)
})

test('a new NUX run discards the previous completed snapshot', async () => {
  let calls = 0
  const discovery = createNuxBrowserImportDiscovery(async () => ++calls === 1 ? denied : empty)
  discovery.prewarm()
  await new Promise<void>((resolve) => setImmediate(resolve))
  discovery.reset()
  assert.equal(discovery.hasSnapshot(), false)
  assert.equal(await discovery.consume(), empty)
  assert.equal(calls, 2)
})
