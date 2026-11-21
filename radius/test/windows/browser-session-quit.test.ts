import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { flushBrowserSessionsBeforeQuit } from '../../src/main/windows/browser-session-quit.ts'

test('quit waits for every eligible window acknowledgement without flushing private or non-browser windows', async () => {
  const pending = new Map<number, (ok: boolean) => void>()
  let done = false
  const failures: number[] = []
  const task = flushBrowserSessionsBeforeQuit([1, 2, 3, 4], {
    eligible: id => id <= 2,
    flush: id => new Promise(resolve => { pending.set(id, resolve) }),
    failed: id => { failures.push(id) },
  }).then(() => { done = true })
  assert.deepEqual([...pending.keys()], [1, 2])
  pending.get(1)!(true)
  await Promise.resolve()
  assert.equal(done, false)
  pending.get(2)!(true)
  await task
  assert.equal(done, true)
  assert.deepEqual(failures, [])
})

test('a timeout or rejection does not skip the remaining window flushes', async () => {
  const calls: number[] = []
  const failures: number[] = []
  await flushBrowserSessionsBeforeQuit([1, 2, 3], {
    eligible: () => true,
    flush: async id => {
      calls.push(id)
      if (id === 1) throw new Error('renderer unavailable')
      return id !== 2
    },
    failed: id => { failures.push(id) },
  })
  assert.deepEqual(calls, [1, 2, 3])
  assert.deepEqual(failures.sort(), [1, 2])
})

test('ordinary quit flushes through the existing native session acknowledgement before teardown', () => {
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const cleanup = main.slice(main.indexOf('async function prepareAppQuit()'), main.indexOf("app.on('before-quit'"))
  assert.match(cleanup, /await flushBrowserSessionsBeforeQuit/)
  assert.match(cleanup, /flush: window => flushTabSessionForWindow\(window, 'quit'\)/)
  assert.match(cleanup, /profileIdShouldPersistBrowserState/)
  assert(cleanup.indexOf('await flushBrowserSessionsBeforeQuit') < cleanup.indexOf('browserSessions.disposeAll'))
  assert(cleanup.indexOf('async function runAppQuitCleanup()') > cleanup.indexOf('flushSessionsStorage'))
  assert.match(main, /appQuitLifecycle\.willQuit\(event\)/)
})
